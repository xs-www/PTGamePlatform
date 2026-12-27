// @static-doc
// 作用：M1 真实 PostgreSQL HTTP 冒烟：随机 schema、迁移、账号、发布、收藏、运行时隔离与登出撤销。
// @end-static-doc

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

process.loadEnvFile('.env');
const schema='gp_m1_verify_'+randomBytes(6).toString('hex');
const url=new URL(process.env.DATABASE_URL);
url.searchParams.set('schema',schema);
const port=28603;
const origin='http://127.0.0.1:'+port;
const key=randomBytes(32).toString('hex');
const dataRoot=resolve('.data',schema);
const dbEnv={...process.env,DATABASE_URL:url.toString()};
const prisma=['apps/core/node_modules/prisma/build/index.js'];
const migration=spawnSync(process.execPath,[...prisma,'migrate','deploy','--schema','apps/core/prisma/schema.prisma'],{env:dbEnv,stdio:'inherit',windowsHide:true});
if(migration.status!==0)throw new Error('Unable to prepare isolated smoke-test schema');
const child=spawn(process.execPath,['apps/core/dist/main.js'],{env:{...dbEnv,CORE_PORT:String(port),GAME_PORT:String(port),PORTAL_ORIGINS:origin,ADMIN_SETUP_TOKEN:key,REGISTRATION_CODE:'',GAME_DATA_ROOT:dataRoot},stdio:['ignore','pipe','pipe'],windowsHide:true});
let output='';
child.stdout.on('data',b=>{output+=b;});
child.stderr.on('data',b=>{output+=b;});
const http=(path,options={})=>new Promise((ok,fail)=>{
 const req=request(origin+path,{method:options.method??'GET',headers:{Origin:origin,...options.headers},timeout:10000},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));});
 req.on('error',fail);req.on('timeout',()=>req.destroy(new Error('timeout')));req.end(options.body);
});
const json=(path,body,cookie)=>http(path,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
const value=(r)=>JSON.parse(r.body.toString());
const cookie=(r)=>r.headers['set-cookie'][0].split(';')[0];
try {
 let live=false;
 for(let i=0;i<35;i++){if(child.exitCode!==null)break;try{if((await http('/api/v1/health/live')).status===200){live=true;break;}}catch{/* wait */}await sleep(250);}
 assert(live,'Core did not start');
 const admin=await json('/api/v1/auth/register',{username:'verifyadmin',password:'Verify_password_123',adminToken:key});
 assert.equal(admin.status,201,admin.body.toString());assert.equal(value(admin).user.role,'admin');
 const ac=cookie(admin);
 const player=await json('/api/v1/auth/register',{username:'verifyplayer',password:'Verify_password_123'});
 assert.equal(player.status,201,player.body.toString());assert.equal(value(player).user.role,'player');const pc=cookie(player);
 const zip=await readFile('dist/signal-puzzle-1.0.0.zip');
 const upload=async(c)=>http('/api/v1/admin/releases',{method:'POST',headers:{'Content-Type':'application/zip',Cookie:c},body:zip});
 assert.equal((await upload(pc)).status,403);
 const pub=await upload(ac);assert.equal(pub.status,201,pub.body.toString());assert.equal(value(pub).id,'signal-puzzle');
 assert.equal((await upload(ac)).status,409);
 const catalog=await http('/api/v1/games',{headers:{Cookie:pc}});
 assert.equal(catalog.status,200,catalog.body.toString());const g=value(catalog).games[0];assert.equal(g.id,'signal-puzzle');
 const fav=await json('/api/v1/games/signal-puzzle/favorite',{enabled:true},pc);assert.equal(fav.status,201,fav.body.toString());
 const list=await http('/api/v1/games',{headers:{Cookie:pc}});assert.equal(value(list).games[0].favorite,true);
 const entry=new URL(g.entry);
 const wrong=await http(entry.pathname);assert.equal(wrong.status,404);
 const runtime=await http(entry.pathname,{headers:{Host:entry.host}});assert.equal(runtime.status,200,runtime.body.toString());assert(runtime.body.toString().includes('信号灯谜题'));assert(runtime.headers['content-security-policy']);
 const badLogin=await json('/api/v1/auth/login',{username:'verifyplayer',password:'Wrong_password'});assert.equal(badLogin.status,401);
 const login=await json('/api/v1/auth/login',{username:'verifyplayer',password:'Verify_password_123'});assert.equal(login.status,201);
 const session=cookie(login);
 const profile=await json('/api/v1/auth/profile',{displayName:'测试昵称'},session);assert.equal(profile.status,201);assert.equal(value(profile).user.displayName,'测试昵称');
 const change=await json('/api/v1/auth/password',{oldPassword:'Verify_password_123',newPassword:'Verify_new_password_123'},session);assert.equal(change.status,201,change.body.toString());
 assert.equal((await http('/api/v1/games',{headers:{Cookie:session}})).status,401);
 const newSession=cookie(change);assert.equal((await json('/api/v1/auth/logout',{},newSession)).status,201);
 assert.equal((await http('/api/v1/games',{headers:{Cookie:newSession}})).status,401);
 assert.equal((await http('/api/v1/auth/register',{method:'POST',headers:{Origin:'http://evil.test','Content-Type':'application/json'},body:'{}'})).status,403);
 console.log('M1 E2E PASS: migrations, admin/user registration, authorization, ZIP publish, duplicate rejection, catalog, favorite, isolated runtime, login/logout, CSRF.');
}catch(e){console.error(e);console.error(output);process.exitCode=1;}finally{
 if(child.exitCode===null&&child.signalCode===null){const done=new Promise(ok=>child.once('exit',ok));child.kill();await done;}
 // Clean up only the unique schema and data directory created by this invocation.
 const cleanup=spawnSync(process.execPath,[...prisma,'db','execute','--schema','apps/core/prisma/schema.prisma','--stdin'],{env:dbEnv,input:'DROP SCHEMA "'+schema+'" CASCADE;',stdio:['pipe','inherit','inherit']});
 if(cleanup.status!==0){console.error('Test schema cleanup failed:',schema);process.exitCode=1;}
 await rm(dataRoot,{recursive:true,force:true});
}
