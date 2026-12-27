// @static-doc
// 作用：M2 真实 PostgreSQL HTTP 冒烟：离线发布、重启恢复、NAS 归档、多用户固定、清理与运行时素材。
// @end-static-doc

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const {readZip,writeZip}=createRequire(import.meta.url)('../apps/core/dist/zip.js');
process.loadEnvFile('.env');
const schema='gp_m2_verify_'+randomBytes(6).toString('hex'),url=new URL(process.env.DATABASE_URL);
url.searchParams.set('schema',schema);
const root=resolve('.data',schema),hot=join(root,'hot'),nas=join(root,'nas');
const port=28604,origin='http://127.0.0.1:'+port,key=randomBytes(32).toString('hex'),marker=randomBytes(16).toString('hex');
const dbEnv={...process.env,DATABASE_URL:url.toString()};
const prisma=['apps/core/node_modules/prisma/build/index.js'];
const migrate=spawnSync(process.execPath,[...prisma,'migrate','deploy','--schema','apps/core/prisma/schema.prisma'],{env:dbEnv,stdio:'inherit',windowsHide:true});
if(migrate.status!==0)throw new Error('Unable to prepare isolated M2 schema');
let child,output='';
const http=(path,options={})=>new Promise((ok,fail)=>{
 const req=request(origin+'/api/v1'+path,{method:options.method??'GET',headers:{Origin:origin,...options.headers},timeout:20000},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));});
 req.on('error',fail);req.on('timeout',()=>req.destroy(new Error('timeout')));req.end(options.body);
});
const value=r=>JSON.parse(r.body.toString());
const cookie=r=>r.headers['set-cookie'][0].split(';')[0];
const get=(path,c)=>http(path,{headers:{Cookie:c}});
const post=(path,body,c)=>http(path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:c??''},body:JSON.stringify(body)});
const upload=(path,body,c)=>http(path,{method:'POST',headers:{'Content-Type':'application/zip',Cookie:c},body});
const expect=(r,status)=>{assert.equal(r.status,status,r.body.toString().slice(0,500));return r;};
async function until(fn,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await sleep(300);}throw new Error('Timed out waiting for state');}
async function stop(){if(child&&child.exitCode===null&&child.signalCode===null){const done=new Promise(ok=>child.once('exit',ok));child.kill();await done;}}
async function start(){
 child=spawn(process.execPath,['apps/core/dist/main.js'],{env:{...dbEnv,CORE_PORT:String(port),GAME_PORT:String(port),PORTAL_ORIGINS:origin,ADMIN_SETUP_TOKEN:key,REGISTRATION_CODE:'',GAME_DATA_ROOT:hot,NAS_ROOT:nas,NAS_ID:marker,STORAGE_POLL_MS:'1000',STORAGE_LEASE_MS:'1000',HOT_RESERVE_BYTES:'0'},stdio:['ignore','pipe','pipe'],windowsHide:true});
 child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 await until(async()=>{if(child.exitCode!==null)throw new Error('Core exited');try{return (await http('/health/live')).status===200;}catch{return false;}});
}
try{
 await mkdir(nas,{recursive:true}); // Intentional unmounted lookalike; no marker.
 await start();
 const ac=cookie(expect(await post('/auth/register',{username:'m2admin',password:'M2_password_123',adminToken:key}),201));
 const pc=cookie(expect(await post('/auth/register',{username:'m2player',password:'M2_password_123'}),201));
 const pc2=cookie(expect(await post('/auth/register',{username:'m2player2',password:'M2_password_123'}),201));
 const source=readZip(await readFile('dist/signal-puzzle-1.0.0.zip')).filter(f=>f.type==='file');
 const id='signal-puzzle',manifest=JSON.parse(source.find(f=>f.path==='manifest.json').data);
 const v1=writeZip([...source,{path:'client/old-only.txt',data:Buffer.from('old version only')}]);
 const assetData=Buffer.from('shared asset payload');
 const assets=writeZip([{path:'manifest.json',data:Buffer.from(JSON.stringify({id:'shared-pack',version:'1.0.0',title:'Shared pack',category:'text',tags:['test']}))},{path:'files/shared.txt',data:assetData}]);
 const v2=writeZip([...source.map(f=>f.path==='manifest.json'?{path:f.path,data:Buffer.from(JSON.stringify({...manifest,version:'2.0.0',assets:[{id:'shared-pack',version:'1.0.0'}]}))}:f),{path:'client/shared.txt',data:assetData}]);
 expect(await upload('/admin/releases',v1,ac),201);
 expect(await upload('/admin/releases',v2,ac),400); // Missing exact asset dependency.
 expect(await upload('/admin/assets',assets,pc),403);
 expect(await upload('/admin/assets',assets,ac),201);
 expect(await upload('/admin/assets',assets,ac),409);
 expect(await upload('/admin/releases',v2,ac),201);
 expect(await post('/games/'+id+'/pin',{version:'1.0.0'},pc),201);
 expect(await post('/games/'+id+'/pin',{version:'1.0.0'},pc2),201);
 const stats=async()=>value(expect(await get('/admin/storage',ac),200));
 const versions=async c=>value(expect(await get('/games/'+id+'/versions',c),200));
 const s=await stats();assert(s.hotBytes<s.logicalBytes);assert.equal(s.nasOnline,false);
 assert.equal((await versions(pc)).find(v=>v.version==='1.0.0').pinned,true);
 expect(await post('/admin/storage/cleanup',{},pc),403);
 expect(await post('/admin/storage/cleanup',{},ac),503);
 // Restart while offline; durable DB queue and user pins must survive.
 await stop();await start();assert.equal((await versions(pc)).find(v=>v.version==='1.0.0').pinned,true);
 await writeFile(join(nas,'.gameplatform-nas-id'),marker);
 await until(async()=>{const s=await stats();return s.nasOnline&&s.jobs.length===3&&s.jobs.every(j=>j.state==='archived');},60000);
 expect(await post('/games/'+id+'/pin',{version:null},pc),201);
 await sleep(1200);
 assert.equal(value(expect(await post('/admin/storage/cleanup',{},ac),201)).freedBytes,0); // Player 2 still pins v1.
 expect(await post('/games/'+id+'/pin',{version:null},pc2),201);
 assert(value(expect(await post('/admin/storage/cleanup',{},ac),201)).freedBytes>0);
 assert.equal((await versions(pc)).find(v=>v.version==='1.0.0').state,'unavailable');
 expect(await writeFile(join(nas,'.gameplatform-nas-id'),'wrong').then(()=>post('/admin/storage/cleanup',{},ac)),503);
 expect(await get('/games/'+id+'/versions/1.0.0/download',pc),409);
 await writeFile(join(nas,'.gameplatform-nas-id'),marker);
 await until(async()=> (await versions(pc)).find(v=>v.version==='1.0.0').state==='available',60000);
 const downloaded=expect(await get('/games/'+id+'/versions/1.0.0/download',pc),200);
 const downloadedFiles=readZip(downloaded.body);
 assert.equal(downloadedFiles.find(f=>f.path==='client/old-only.txt').data.toString(),'old version only');
 const launch=value(expect(await post('/games/'+id+'/versions/2.0.0/launch',{},pc),201));assert.equal(launch.state,'available');
 const runtime=expect(await http('/runtime/'+id+'/2.0.0/assets/shared-pack/1.0.0/shared.txt',{headers:{Host:new URL(launch.game.entry).host}}),200);
 assert.deepEqual(runtime.body,assetData);
 expect(await http('/runtime/'+id+'/1.0.0/assets/shared-pack/1.0.0/shared.txt',{headers:{Host:new URL(launch.game.entry).host}}),404);
 console.log('M2 E2E PASS: offline publication, persistent queue, restart, NAS recovery, dedup, dependency lock, multi-user pins, cleanup and restoration, download and runtime authorization.');
}catch(e){console.error(e);console.error(output);process.exitCode=1;}finally{
 await stop();
 const cleanup=spawnSync(process.execPath,[...prisma,'db','execute','--schema','apps/core/prisma/schema.prisma','--stdin'],{env:dbEnv,input:'DROP SCHEMA "'+schema+'" CASCADE;',stdio:['pipe','inherit','inherit']});
 if(cleanup.status!==0)process.exitCode=1;
 await rm(root,{recursive:true,force:true});
}
