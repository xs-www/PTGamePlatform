// @static-doc
// 作用：不可变 SHA-256 热/冷存储服务：Blob 读写校验、NAS 归档/恢复队列、缓存保护与清理。
//
// ## 契约与约束
// - 所有热/NAS 读写与删除都经 exclusive() 串行；同一 Core 实例独占本机热存储。
// - 先校验 Blob/归档清单，再改 DB 状态或删除；NAS 不可用时保留唯一副本并指数退避重试。
// - M2 的 release/asset 以及 M3 的 backup StorageBundle 共用队列；备份清单写到 backups/。
// - M4 relay 发行禁止版本固定；固定接口对 non-singleplayer 返回 VERSION_LOCKED。
// @end-static-doc

import { BadRequestException, ConflictException, Inject, Injectable, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, stat, statfs, readdir, lstat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { DbService } from './db.service';
import { safePath } from './zip';
import { apiError } from './api-error';

export const hotRoot=()=>resolve(process.env.GAME_DATA_ROOT??resolve(__dirname,'../../../.data/games'));
export const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
export function blobPath(root:string,hash:string) {
  if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid blob hash');
  return join(root,'blobs','sha256',hash.slice(0,2),hash);
}
type InputFile={path:string;data:Buffer};
type Bundle=Prisma.StorageBundleGetPayload<{include:{files:{include:{blob:true}}}}>;
const include={files:{include:{blob:true}}} as const;
const exists=async(path:string)=>{try{return (await stat(path)).isFile();}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}};
const errorText=(e:unknown)=>e instanceof Error?e.message.slice(0,500):'Storage error';
const leaseMs=()=>Math.max(1000,Number(process.env.STORAGE_LEASE_MS)||5*60_000);

export async function verifyBlob(root:string,hash:string,bytes:bigint) {
  const data=await readFile(blobPath(root,hash));
  if(BigInt(data.length)!==bytes||digest(data)!==hash)throw new Error('Blob checksum mismatch: '+hash);
  return data;
}
export async function putBlob(root:string,data:Buffer) {
  const hash=digest(data),target=blobPath(root,hash);
  if(await exists(target)){await verifyBlob(root,hash,BigInt(data.length));return hash;}
  await mkdir(dirname(target),{recursive:true});
  const temp=target+'.'+randomUUID()+'.tmp';
  try{await writeFile(temp,data,{flag:'wx',mode:0o600,flush:true});await rename(temp,target);await verifyBlob(root,hash,BigInt(data.length));}
  finally{await rm(temp,{force:true});}
  return hash;
}
export async function checkNas(root:string,expected:string) {
  if(!expected||!root)throw new Error('NAS is not configured');
  if((await readFile(join(root,'.gameplatform-nas-id'),'utf8')).trim()!==expected)throw new Error('NAS marker mismatch');
  const probe=join(root,'.gp-probe-'+randomUUID());
  try{await writeFile(probe,expected,{flag:'wx',flush:true});if(await readFile(probe,'utf8')!==expected)throw new Error('NAS read/write probe failed');}
  finally{await rm(probe,{force:true});}
}

@Injectable()
export class StorageService implements OnModuleInit,OnModuleDestroy {
  private tail:Promise<unknown>=Promise.resolve();
  private timer?:ReturnType<typeof setInterval>;
  private running=false;
  private stopped=false;
  private nasOnline=false;
  private outstandingNas:Promise<unknown>|null=null;
  constructor(@Inject(DbService) private readonly db:DbService){}
  // Single Core instance owns the hot root. Serialize mutation, eviction and reads.
  exclusive<T>(fn:()=>Promise<T>):Promise<T>{
    const result=this.tail.then(fn,fn);this.tail=result.catch(()=>undefined);return result;
  }
  onModuleInit(){
    this.timer=setInterval(()=>void this.tick(),Math.max(1000,Number(process.env.STORAGE_POLL_MS)||5000));
    this.timer.unref();void this.tick();
  }
  async onModuleDestroy(){this.stopped=true;clearInterval(this.timer);await this.tail;}
  // Operating-system SMB calls may not be cancellable. Stop waiting after the
  // budget; do not start another operation until the outstanding one settles.
  private async boundedNas<T>(fn:()=>Promise<T>):Promise<T>{
    if(this.outstandingNas)throw new Error('Previous NAS operation still outstanding');
    const work=fn();this.outstandingNas=work;
    void work.finally(()=>{if(this.outstandingNas===work)this.outstandingNas=null;}).catch(()=>undefined);
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{return await Promise.race([work,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('NAS operation timed out')),Math.max(1000,Number(process.env.NAS_TIMEOUT_MS)||15000));})]);}
    finally{clearTimeout(timer);}
  }
  private async nas(){
    const path=process.env.NAS_ROOT,id=process.env.NAS_ID;
    if(!path||!id)throw new Error('NAS is not configured');
    const root=resolve(path);
    if(root===hotRoot()||root.startsWith(hotRoot()+sep)||hotRoot().startsWith(root+sep))throw new Error('Hot and NAS roots must be separate');
    await this.boundedNas(()=>checkNas(root,id));return root;
  }
  private async space(bytes:number){
    await mkdir(hotRoot(),{recursive:true});
    const s=await statfs(hotRoot(),{bigint:true});
    const reserve=BigInt(Math.max(0,Number(process.env.HOT_RESERVE_BYTES)||0));
    if(s.bavail*s.bsize<BigInt(bytes)+reserve)throw new ServiceUnavailableException('Hot storage has insufficient free space');
  }
  async prepare(files:InputFile[]) {
    let needed=0;const unique=new Map(files.map(f=>[digest(f.data),f.data]));
    for(const [hash,data] of unique)if(!await exists(blobPath(hotRoot(),hash)))needed+=data.length;
    await this.space(needed);
    for(const data of unique.values())await putBlob(hotRoot(),data);
    return files.map(f=>({path:f.path,hash:digest(f.data),bytes:BigInt(f.data.length)}));
  }
  async record(tx:Prisma.TransactionClient,id:string,kind:string,manifest:Prisma.InputJsonValue,files:Awaited<ReturnType<StorageService['prepare']>>){
    await tx.storageBundle.create({data:{id,kind,manifest}});
    const hashes=new Map(files.map(f=>[f.hash,f.bytes]));
    await tx.blob.createMany({data:[...hashes].map(([hash,bytes])=>({hash,bytes})),skipDuplicates:true});
    const known=await tx.blob.findMany({where:{hash:{in:[...hashes.keys()]}}});
    if(known.length!==hashes.size||known.some(b=>b.bytes!==hashes.get(b.hash)))throw new Error('Blob size mismatch');
    await tx.storageFile.createMany({data:files.map(f=>({bundleId:id,path:f.path,hash:f.hash}))});
  }
  private bundle(id:string){return this.db.storageBundle.findUnique({where:{id},include});}
  async available(id:string){
    const b=await this.bundle(id);if(!b)return false;
    for(const f of b.files)if(!await exists(blobPath(hotRoot(),f.hash)))return false;
    return true;
  }
  async releaseAvailable(key:string,releaseId:string){
    if(!await this.available(key))return false;
    for(const d of await this.db.assetDependency.findMany({where:{releaseId}}))if(!await this.available(d.bundleId))return false;
    return true;
  }
  async requestRestore(key:string,releaseId?:string){
    const ids=[key,...(releaseId?(await this.db.assetDependency.findMany({where:{releaseId}})).map(d=>d.bundleId):[])];
    for(const id of ids)if(!await this.available(id)){
      await this.db.storageBundle.updateMany({where:{id,restorePending:false},data:{restorePending:true,nextAttempt:new Date(),attempts:0}});
    }
    if(releaseId)await this.lease(key,releaseId);
  }
  async lease(key:string,releaseId:string){
    const until=new Date(Date.now()+leaseMs());
    await this.db.storageBundle.updateMany({where:{id:{in:[key,...(await this.db.assetDependency.findMany({where:{releaseId}})).map(d=>d.bundleId)]}},data:{leaseUntil:until}});
  }
  async read(key:string,path:string){
    const f=await this.db.storageFile.findUnique({where:{bundleId_path:{bundleId:key,path}},include:{blob:true}});
    if(!f)return null;
    if(!await exists(blobPath(hotRoot(),f.hash)))throw new ServiceUnavailableException('Version is not cached; request restoration first');
    return verifyBlob(hotRoot(),f.hash,f.blob.bytes);
  }
  async files(key:string){
    const b=await this.bundle(key);if(!b)throw new ServiceUnavailableException('Version migration pending');
    return Promise.all(b.files.map(async f=>({path:f.path,data:await verifyBlob(hotRoot(),f.hash,f.blob.bytes)})));
  }
  private manifestPath(root:string,b:Bundle){return join(root,b.kind==='asset'?'assets':b.kind==='backup'?'backups':'releases',b.id,'manifest.json');}
  private async manifestData(b:Bundle){
    const release=b.kind==='release'?await this.db.release.findUnique({where:{storageKey:b.id},include:{dependencies:true}}):null;
    return JSON.stringify({manifest:b.manifest,dependencies:release?.dependencies.map(d=>d.bundleId).sort()??[],files:b.files.map(f=>({path:f.path,hash:f.hash,bytes:f.blob.bytes.toString()})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)});
  }
  private async verifyArchive(root:string,b:Bundle){
    if(await readFile(this.manifestPath(root,b),'utf8')!==await this.manifestData(b))throw new Error('Archive manifest mismatch');
    for(const f of b.files)await verifyBlob(root,f.hash,f.blob.bytes);
  }
  private async archive(root:string,b:Bundle){
    if(b.kind==='release'){
      const r=await this.db.release.findUniqueOrThrow({where:{storageKey:b.id},include:{dependencies:true}});
      for(const d of r.dependencies){const dep=await this.bundle(d.bundleId);if(dep?.archiveState!=='archived')throw new Error('Waiting for asset archive');await this.verifyArchive(root,dep);}
    }
    for(const f of b.files){
      if(await exists(blobPath(root,f.hash)))await verifyBlob(root,f.hash,f.blob.bytes);
      else await putBlob(root,await verifyBlob(hotRoot(),f.hash,f.blob.bytes));
    }
    const target=this.manifestPath(root,b),temp=target+'.'+randomUUID()+'.tmp';
    await mkdir(dirname(target),{recursive:true});
    try{await writeFile(temp,await this.manifestData(b),{flag:'wx',flush:true});await rename(temp,target);}
    finally{await rm(temp,{force:true});}
    await this.verifyArchive(root,b);await checkNas(root,process.env.NAS_ID!);
  }
  private async restore(root:string,b:Bundle){
    await this.verifyArchive(root,b);
    let size=0;for(const f of b.files)if(!await exists(blobPath(hotRoot(),f.hash)))size+=Number(f.blob.bytes);
    await this.space(size);
    for(const f of b.files)await putBlob(hotRoot(),await verifyBlob(root,f.hash,f.blob.bytes));
    await checkNas(root,process.env.NAS_ID!);
  }
  // Adopt M1's immutable directories without modifying them until the DB commit.
  async adopt(key:string,manifest:Prisma.JsonValue){
    if(await this.bundle(key))return;
    const dir=join(hotRoot(),key),files:InputFile[]=[];
    const walk=async(path:string)=>{
      for(const e of await readdir(join(dir,path),{withFileTypes:true})){
        const relative=path?path+'/'+e.name:e.name;safePath(relative);
        const full=join(dir,relative);if((await lstat(full)).isSymbolicLink())throw new Error('Legacy symlink rejected');
        if(e.isDirectory())await walk(relative);else if(e.isFile())files.push({path:relative,data:await readFile(full)});else throw new Error('Invalid legacy entry');
      }
    };
    await walk('');if(!files.some(f=>f.path==='manifest.json'))throw new Error('Legacy manifest missing');
    const prepared=await this.prepare(files);
    await this.db.$transaction(tx=>this.record(tx,key,'release',manifest as Prisma.InputJsonValue,prepared),{timeout:30000});
    // The original directory is now redundant; only remove it after successful adoption.
    await rm(dir,{recursive:true,force:true}).catch(e=>console.error('Legacy cleanup:',errorText(e)));
  }
  async tick(){
    if(this.running||this.stopped)return;this.running=true;
    try{await this.exclusive(async()=>{
      const releases=await this.db.release.findMany({select:{storageKey:true,manifest:true}});
      const known=new Set((await this.db.storageBundle.findMany({select:{id:true}})).map(b=>b.id));
      for(const r of releases)if(!known.has(r.storageKey))try{await this.adopt(r.storageKey,r.manifest);}catch(e){console.error('Legacy adoption:',errorText(e));}
      let root:string|undefined;
      try{root=await this.nas();this.nasOnline=true;}catch{this.nasOnline=false;}
      const jobs=await this.db.storageBundle.findMany({where:{nextAttempt:{lte:new Date()},OR:[{archiveState:{not:'archived'}},{restorePending:true}]},include,orderBy:[{kind:'asc'},{nextAttempt:'asc'}],take:root?1:20});
      for(const b of jobs){
        try{
          if(!root)throw new Error('NAS unavailable or marker mismatch');
          if(b.archiveState!=='archived'){await this.db.storageBundle.update({where:{id:b.id},data:{archiveState:'copying'}});await this.boundedNas(()=>this.archive(root!,b));}
          if(b.restorePending)await this.boundedNas(()=>this.restore(root!,b));
          await this.db.storageBundle.update({where:{id:b.id},data:{archiveState:'archived',restorePending:false,attempts:0,lastError:null,...(b.restorePending?{leaseUntil:new Date(Date.now()+leaseMs())}:{})}});
        }catch(e){
          if(this.outstandingNas)this.nasOnline=false;
          await this.db.storageBundle.update({where:{id:b.id},data:{archiveState:b.archiveState==='archived'?'archived':'retry',attempts:{increment:1},lastError:errorText(e),nextAttempt:new Date(Date.now()+Math.min(300_000,1000*2**Math.min(b.attempts,8)))}});
        }
      }
    });}catch(e){console.error('Storage worker:',errorText(e));}finally{this.running=false;}
  }
  async pin(userId:string,gameId:string,version:string|null){
    return this.exclusive(async()=>{
      if(version===null){await this.db.versionPin.deleteMany({where:{userId,gameId}});return {version:null,state:'unpinned'};}
      const r=await this.db.release.findUnique({where:{gameId_version:{gameId,version}}});
      if(!r)throw new BadRequestException('Unknown version');
      if((r.manifest as {mode?:unknown}).mode!=='singleplayer')throw apiError(409,'VERSION_LOCKED','联网游戏版本已锁定，不能固定历史版本');
      await this.adopt(r.storageKey,r.manifest);
      const limit=BigInt(Number(process.env.PIN_QUOTA_BYTES)||1024*1024*1024);
      const pins=await this.db.versionPin.findMany({where:{userId,gameId:{not:gameId}},include:{release:true}});
      const pinnedReleases=[r,...pins.map(p=>p.release)];
      const dependencies=await this.db.assetDependency.findMany({where:{releaseId:{in:pinnedReleases.map(p=>p.id)}}});
      const files=await this.db.storageFile.findMany({where:{bundleId:{in:[...pinnedReleases.map(p=>p.storageKey),...dependencies.map(d=>d.bundleId)]}},include:{blob:true}});
      const unique=new Map(files.map(f=>[f.hash,f.blob.bytes]));
      if([...unique.values()].reduce((n,b)=>n+b,0n)>limit)throw new ConflictException('Pin quota exceeded');
      await this.db.versionPin.upsert({where:{userId_gameId:{userId,gameId}},create:{userId,gameId,releaseId:r.id},update:{releaseId:r.id}});
      await this.requestRestore(r.storageKey,r.id);
      return {version,state:await this.releaseAvailable(r.storageKey,r.id)?'available':'pending'};
    });
  }
  private async protectedIds(){
    const releases=await this.db.release.findMany({
      where:{OR:[
        {active:true},
        {pins:{some:{}}},
        {deployments:{some:{status:{in:['building','deploying','active','recovery_required']}}}},
      ]},
      include:{dependencies:true},
    });
    const ids=new Set(releases.flatMap(r=>[r.storageKey,...r.dependencies.map(d=>d.bundleId)]));
    for(const b of await this.db.storageBundle.findMany({where:{OR:[{archiveState:{not:'archived'}},{restorePending:true},{leaseUntil:{gt:new Date()}}]}}))ids.add(b.id);
    for(const d of await this.db.assetDependency.findMany({include:{release:true}}))if(ids.has(d.release.storageKey))ids.add(d.bundleId);
    return ids;
  }
  async stats(){
    return this.exclusive(async()=>{
      const bundles=await this.db.storageBundle.findMany({include}),protectedIds=await this.protectedIds();
      const blobs=await this.db.blob.findMany();let hot=0,logical=0,reclaimable=0;
      const hotHashes=new Set<string>();for(const b of blobs)if(await exists(blobPath(hotRoot(),b.hash))){hot+=Number(b.bytes);hotHashes.add(b.hash);}
      const protectedHashes=new Set(bundles.filter(b=>protectedIds.has(b.id)).flatMap(b=>b.files.map(f=>f.hash)));
      for(const b of blobs)if(hotHashes.has(b.hash)&&!protectedHashes.has(b.hash))reclaimable+=Number(b.bytes);
      for(const b of bundles)for(const f of b.files)logical+=Number(f.blob.bytes);
      const releases=await this.db.release.findMany({include:{dependencies:true}});
      const games=Object.values(Object.fromEntries(releases.map(r=>[r.gameId,{id:r.gameId,logicalBytes:0,hotBytes:0,hashes:new Set<string>()}])));
      for(const g of games)for(const r of releases.filter(r=>r.gameId===g.id)){
        g.logicalBytes+=Number(r.bytes);
        const keys=[r.storageKey,...r.dependencies.map(d=>d.bundleId)];
        for(const f of bundles.filter(b=>r.dependencies.some(d=>d.bundleId===b.id)).flatMap(b=>b.files))g.logicalBytes+=Number(f.blob.bytes);
        for(const f of bundles.filter(b=>keys.includes(b.id)).flatMap(b=>b.files))if(hotHashes.has(f.hash)&&!g.hashes.has(f.hash)){g.hashes.add(f.hash);g.hotBytes+=Number(f.blob.bytes);}
      }
      return {nasOnline:this.nasOnline,hotBytes:hot,logicalBytes:logical,reclaimableBytes:reclaimable,games:games.map(({id,logicalBytes,hotBytes})=>({id,logicalBytes,hotBytes})),jobs:bundles.map(b=>({id:b.id,kind:b.kind,manifest:b.manifest,state:b.archiveState,restorePending:b.restorePending,error:b.lastError,attempts:b.attempts,bytes:b.files.reduce((n,f)=>n+Number(f.blob.bytes),0)}))};
    });
  }
  async cleanup(){
    return this.exclusive(async()=>{
      const root=await this.nas().catch(()=>{throw new ServiceUnavailableException('NAS unavailable; no cache removed');});
      const keep=await this.protectedIds(),bundles=await this.db.storageBundle.findMany({include});
      const protectedHashes=new Set(bundles.filter(b=>keep.has(b.id)).flatMap(b=>b.files.map(f=>f.hash)));
      const candidates=bundles.filter(b=>!keep.has(b.id)&&b.archiveState==='archived');
      // Verify every referencing bundle before discarding any shared bytes.
      for(const b of candidates)await this.boundedNas(()=>this.verifyArchive(root,b));
      let freed=0;const removed=new Set<string>();
      for(const b of candidates)for(const f of b.files){
        if(protectedHashes.has(f.hash)||removed.has(f.hash)||!await exists(blobPath(hotRoot(),f.hash)))continue;
        await this.boundedNas(async()=>{await checkNas(root,process.env.NAS_ID!);await verifyBlob(root,f.hash,f.blob.bytes);});
        await rm(blobPath(hotRoot(),f.hash));removed.add(f.hash);freed+=Number(f.blob.bytes);
      }
      return {freedBytes:freed};
    });
  }
}
