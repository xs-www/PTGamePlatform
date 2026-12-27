// @static-doc
// 作用：游戏发行/版本选择/运行时文件解析与活动摘要聚合（M4 relay 锁定、M5 受控独立服务发布/回退）。
//
// ## 契约与约束
// - 发行版本不可覆盖；新 active 版本必须 SemVer 递增，切换和成就定义同步在同一事务。
// - M5 接受 singleplayer、relay 或 dedicated；联网/独立服务只能启动 active、不能固定历史版本。
// - dedicated 先构建镜像，再进入维护期由部署控制器健康验证后事务切换；失败保持旧版本或 recovery_required。
// - 同一游戏已有发行后模式不可变更；relay 升版会在发布事务内关闭旧房间/旧游玩会话并撤销 SDK 令牌。
// - 运行时文件读取受 safePath 与 release 归属限制；launch 在可用后创建活动会话。
// @end-static-doc

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { resolve, extname } from 'node:path';
import { DbService } from './db.service';
import { readZip, safePath } from './zip';
import { StorageService } from './storage.service';
import { ActivityService } from './activity.service';
import { M4_CAPABILITIES, roomSettings, type ReleaseManifest } from './manifest';
import { RoomsService } from './rooms.service';
import { RealtimeService } from './realtime.service';
import { apiError } from './api-error';
import { GAME_ID_PATTERN, runtimeOrigin } from './runtime-origin';
import { DeploymentService, type ControllerDeployResult } from './deployment.service';

export { runtimeOrigin } from './runtime-origin';

export type Manifest = ReleaseManifest;
const requireFromHere=createRequire(__filename);
const {preflightRelease}=requireFromHere(resolve(__dirname,'../../../packages/contracts/src/validate.mjs')) as {preflightRelease(manifest:unknown,entries:unknown[]):{bytes:number}};
const images = new Set(['.png','.jpg','.jpeg','.webp','.gif','.avif']);
const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.avif':'image/avif','.svg':'image/svg+xml','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.mp4':'video/mp4','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8'};
const assetUrl=(m:Manifest,path:string)=>`${runtimeOrigin(m.id)}/api/v1/runtime/${m.id}/${encodeURIComponent(m.version)}/${path.split('/').map(encodeURIComponent).join('/')}`;

@Injectable()
export class GameService {
  private publishing=false;
  constructor(
    @Inject(DbService) private readonly db:DbService,
    @Inject(StorageService) private readonly storage:StorageService,
    @Inject(ActivityService) private readonly activity:ActivityService,
    @Inject(RoomsService) private readonly rooms:RoomsService,
    @Inject(RealtimeService) private readonly realtime:RealtimeService,
    @Inject(DeploymentService) private readonly deployment:DeploymentService,
  ) {}
  async list(userId:string) {
    const games=await this.db.game.findMany({where:{releases:{some:{active:true}}},orderBy:{updatedAt:'desc'},include:{releases:{where:{active:true},take:1},favorites:{where:{userId},select:{userId:true}}}});
    const described=games.flatMap(g=>g.releases.map(release=>{
      const manifest=release.manifest as unknown as Manifest;
      return {...this.describe(manifest),favorite:g.favorites.length>0,updatedAt:g.updatedAt.toISOString(),maintenance:g.maintenance,maintenanceReason:g.maintenanceReason};
    }));
    const activity=await Promise.all(described.map(game=>this.activity.summary(userId,game.id)));
    return described.map((game,index)=>({...game,playtimeSeconds:activity[index]!.playtimeSeconds,lastPlayedAt:activity[index]!.lastPlayedAt,achievementsUnlocked:activity[index]!.achievements.filter(a=>a.unlockedAt).length,achievementsTotal:activity[index]!.achievements.length}));
  }
  async favorite(userId:string,id:string,enabled:boolean) {
    if(!GAME_ID_PATTERN.test(id)||!await this.db.game.findUnique({where:{id}})) throw new NotFoundException('游戏不存在');
    if(enabled) await this.db.favorite.upsert({where:{userId_gameId:{userId,gameId:id}},create:{userId,gameId:id},update:{}});
    else await this.db.favorite.deleteMany({where:{userId,gameId:id}});
    return {favorite:enabled};
  }
  async publish(zip:Buffer) {
    if(this.publishing) throw new ConflictException('有发布任务正在执行');
    this.publishing=true;
    try {
      if(this.packageMode(zip)==='dedicated') return await this.installDedicated(zip);
      return await this.storage.exclusive(()=>this.install(zip));
    } finally {this.publishing=false;}
  }

  private packageMode(zip:Buffer) {
    try {
      const entries=readZip(zip);
      const file=entries.find(x=>x.path==='manifest.json'&&x.type==='file');
      if(!file||file.bytes>65536) return '';
      const parsed:unknown=JSON.parse(file.data.toString('utf8'));
      return parsed&&typeof parsed==='object'&&'mode' in parsed&&typeof parsed.mode==='string'?parsed.mode:'';
    } catch { return ''; }
  }
  private describe(m:Manifest){
    return {id:m.id,title:m.title,description:m.description??'',tags:m.tags??[],version:m.version,engine:m.engine,mode:m.mode,devices:m.client.devices,orientation:m.client.orientation??'any',launchModes:m.client.launchModes,cover:assetUrl(m,m.cover),screenshots:(m.screenshots??[]).map(p=>assetUrl(m,p)),entry:assetUrl(m,m.client.entry),assets:m.assets??[],sdkVersion:m.sdkVersion??null,capabilities:m.capabilities??[],achievements:m.achievements??[],backupSources:(m.backup?.sources??[]).map(source=>({id:source.id,kind:source.kind})),room:m.mode==='relay'?roomSettings(m):null,server:m.mode==='dedicated'&&m.server?{protocolVersion:m.server.protocolVersion,path:'/game-api'}:null};
  }
  async versions(userId:string,id:string){
    return this.storage.exclusive(async()=>{
      const releases=await this.db.release.findMany({where:{gameId:id},orderBy:{createdAt:'desc'},include:{pins:{where:{userId}},dependencies:{include:{bundle:true}},deployments:{orderBy:{createdAt:'desc'},take:1}}});
      if(!releases.length)throw new NotFoundException();
      return Promise.all(releases.map(async r=>{
        const b=await this.db.storageBundle.findUnique({where:{id:r.storageKey}});
        const d=r.deployments[0];
        return {...this.describe(r.manifest as unknown as Manifest),active:r.active,pinned:(r.manifest as unknown as Manifest).mode==='singleplayer'&&r.pins.length>0,bytes:Number(r.bytes),createdAt:r.createdAt,archiveState:b?.archiveState??'migration',state:await this.storage.releaseAvailable(r.storageKey,r.id)?'available':b?.restorePending||r.dependencies.some(d=>d.bundle.restorePending)?'pending':'unavailable',deployment:d?{status:d.status,lastError:d.lastError,healthAt:d.healthAt?.toISOString()??null,imageDigest:d.imageDigest??null}:null};
      }));
    });
  }
  async launch(user:{id:string;displayName:string},id:string,version:string){
    return this.storage.exclusive(async()=>{
      const r=await this.db.release.findUnique({where:{gameId_version:{gameId:id,version}}});if(!r)throw new NotFoundException();
      const g=await this.db.game.findUnique({where:{id},select:{maintenance:true,maintenanceReason:true}});
      if(g?.maintenance) throw apiError(409,'GAME_MAINTENANCE',g.maintenanceReason??'游戏正在维护，请稍后重新开始');
      const manifest=r.manifest as unknown as Manifest;
      if(manifest.mode!=='singleplayer'&&manifest.mode!=='relay'&&manifest.mode!=='dedicated') throw apiError(403,'FORBIDDEN','该发行类型尚未启用');
      if(manifest.mode!=='singleplayer'&&!r.active) throw apiError(409,'VERSION_LOCKED','联网或独立服务游戏只能启动当前活跃版本');
      if(manifest.mode==='dedicated'){
        const d=await this.db.deployment.findFirst({where:{gameId:id,releaseId:r.id,status:'active'},select:{id:true}});
        if(!d) throw apiError(503,'GAME_SERVICE_UNAVAILABLE','独立游戏服务尚未就绪');
      }
      await this.storage.adopt(r.storageKey,r.manifest);
      if(!await this.storage.releaseAvailable(r.storageKey,r.id)){await this.storage.requestRestore(r.storageKey,r.id);return {state:'pending'};}
      await this.storage.lease(r.storageKey,r.id);
      const session=await this.activity.startSession(user,{id:r.id,gameId:r.gameId,version:r.version},runtimeOrigin(id));
      return {state:'available',game:this.describe(r.manifest as unknown as Manifest),session};
    });
  }
  async download(id:string,version:string){
    return this.storage.exclusive(async()=>{
      const r=await this.db.release.findUnique({where:{gameId_version:{gameId:id,version}}});if(!r)throw new NotFoundException();
      await this.storage.adopt(r.storageKey,r.manifest);
      if(!await this.storage.releaseAvailable(r.storageKey,r.id)){await this.storage.requestRestore(r.storageKey,r.id);throw new ConflictException('Restoration queued; retry after version is available');}
      await this.storage.lease(r.storageKey,r.id);return this.storage.files(r.storageKey);
    });
  }
  private parsePackage(zip:Buffer) {
    let entries:ReturnType<typeof readZip>, m:Manifest, bytes:number;
    try {
      entries=readZip(zip);
      const file=entries.find(x=>x.path==='manifest.json'&&x.type==='file');
      if(!file||file.bytes>65536) throw new Error('缺少 manifest.json 或文件过大');
      const parsed:unknown=JSON.parse(file.data.toString('utf8'));
      ({bytes}=preflightRelease(parsed,entries)); m=parsed as Manifest;
      if(!['html5','cocos'].includes(m.engine)||!['singleplayer','relay','dedicated'].includes(m.mode))throw new Error('M5 only supports HTML5/Cocos singleplayer, relay or dedicated');
      if((m.capabilities??[]).some(capability=>!M4_CAPABILITIES.has(capability)))throw new Error('Unsupported SDK capability');
      if(m.mode==='relay'&&(!(m.capabilities??[]).includes('rooms')||!(m.capabilities??[]).includes('realtime')))throw new Error('relay requires rooms and realtime capabilities');
      if(m.mode==='relay'&&roomSettings(m).provider!=='platform')throw new Error('M4 relay only supports platform rooms');
      if(m.mode==='dedicated'){
        if(!m.server||m.server.source.type!=='build')throw new Error('M5 dedicated only supports Dockerfile build sources');
        if((m.capabilities??[]).some(capability=>capability==='rooms'||capability==='realtime'))throw new Error('dedicated releases use their own server; platform rooms/realtime SDK capabilities are relay-only');
        if(m.room?.provider==='platform')throw new Error('dedicated platform room provider is not enabled');
        if(m.server.port<1024)throw new Error('server.port must be 1024–65535 for non-root game containers');
      }
      if((m.capabilities?.length??0)>0&&!m.sdkVersion)throw new Error('SDK capabilities require sdkVersion');
      if(m.engine==='cocos'&&!m.sdkVersion)throw new Error('Cocos releases must declare sdkVersion');
      const allowed=m.mode==='dedicated'?['client/','metadata/','server/']:['client/','metadata/'];
      if(entries.some(e=>e.path!=='manifest.json'&&!allowed.some(root=>e.path===root.slice(0,-1)||e.path.startsWith(root)))) throw new Error('不支持的发行目录');
      for(const path of [m.cover,...(m.screenshots??[])]) if(!images.has(extname(path).toLowerCase())) throw new Error('封面和截图必须为常规位图');
      if(entries.find(e=>e.path===m.cover)!.bytes>2*1024*1024) throw new Error('封面超过2 MiB');
    }catch(error){throw new BadRequestException(error instanceof Error?error.message:'游戏包无效');}
    return {entries,m,bytes};
  }

  private async install(zip:Buffer) {
    const {entries,m,bytes}=this.parsePackage(zip);
    if(m.mode==='dedicated') throw new BadRequestException('dedicated 必须走独立服务部署流程');
    if(await this.db.release.findUnique({where:{gameId_version:{gameId:m.id,version:m.version}}})) throw new ConflictException('该版本已存在，不允许覆盖');
    // Active releases advance monotonically; a player may pin any immutable historical version.
    const old=await this.db.release.findFirst({where:{gameId:m.id,active:true}});
    if(old&&!isGreater(m.version,old.version)) throw new ConflictException('新版本必须高于当前版本');
    if(old&&(old.manifest as unknown as Manifest).mode!==m.mode) throw new ConflictException('已有发行后不能更改游戏模式');
    const key=randomUUID(),deps:string[]=[];
    for(const dep of m.assets??[]){
      const asset=await this.db.assetVersion.findUnique({where:{id_version:dep}});
      if(!asset)throw new BadRequestException('Missing asset dependency: '+dep.id+'@'+dep.version);
      if(!await this.storage.available(asset.bundleId)){await this.storage.requestRestore(asset.bundleId);throw new ConflictException('Asset restoration queued: '+dep.id);}
      deps.push(asset.bundleId);
    }
    const files=await this.storage.prepare(entries.filter(e=>e.type==='file'));
      let closedRoomIds:string[]=[];
      await this.db.$transaction(async tx=>{
        await tx.game.upsert({where:{id:m.id},create:{id:m.id,title:m.title,description:m.description??'',tags:m.tags??[]},update:{title:m.title,description:m.description??'',tags:m.tags??[]}});
        await tx.release.updateMany({where:{gameId:m.id,active:true},data:{active:false}});
        await this.storage.record(tx,key,'release',m as unknown as Prisma.InputJsonValue,files);
        const r=await tx.release.create({data:{gameId:m.id,version:m.version,manifest:m as unknown as Prisma.InputJsonValue,storageKey:key,bytes:BigInt(bytes),active:true}});
        await tx.assetDependency.createMany({data:deps.map(bundleId=>({releaseId:r.id,bundleId}))});
        await this.activity.syncAchievements(tx,m.id,m.version,m.achievements??[]);
        if(m.mode==='relay'){
          const open=await tx.room.findMany({where:{gameId:m.id,state:'open'},select:{id:true}});
          closedRoomIds=open.map(room=>room.id);
          if(closedRoomIds.length){
            const now=new Date();
            await tx.roomMember.updateMany({where:{roomId:{in:closedRoomIds},leftAt:null},data:{leftAt:now,reconnectUntil:null,role:'member'}});
            await tx.room.updateMany({where:{id:{in:closedRoomIds},state:'open'},data:{state:'closed',closedAt:now,closedReason:'RELEASE_CHANGED'}});
          }
          if(old) await this.activity.terminateReleaseSessions(tx,old.id);
        }
      },{isolationLevel:'Serializable',timeout:30000});
      if(m.mode==='relay'){
        for(const roomId of closedRoomIds)this.rooms.forgetRoom(roomId);
        try{await this.realtime.releaseChanged(m.id);}catch(error){console.error('Release realtime notification failed:',error instanceof Error?error.message:'unknown');}
      }
      return {id:m.id,version:m.version,title:m.title,bytes};
  }

  private async installDedicated(zip:Buffer) {
    const {entries,m,bytes}=this.parsePackage(zip);
    if(m.mode!=='dedicated'||!m.server||m.server.source.type!=='build') throw new BadRequestException('dedicated 部署描述无效');
    const server=m.server;
    if(await this.db.release.findUnique({where:{gameId_version:{gameId:m.id,version:m.version}}})) throw new ConflictException('该版本已存在，不允许覆盖');
    const old=await this.db.release.findFirst({where:{gameId:m.id,active:true}});
    const latest=await this.db.release.findFirst({where:{gameId:m.id},orderBy:{createdAt:'desc'}});
    if(latest&&(latest.manifest as unknown as Manifest).mode!==m.mode) throw new ConflictException('已有发行后不能更改游戏模式');
    if(old&&!isGreater(m.version,old.version)) throw new ConflictException('新版本必须高于当前版本');
    const deps:string[]=[];
    for(const dep of m.assets??[]){
      const asset=await this.db.assetVersion.findUnique({where:{id_version:dep}});
      if(!asset)throw new BadRequestException('Missing asset dependency: '+dep.id+'@'+dep.version);
      if(!await this.storage.available(asset.bundleId)){await this.storage.requestRestore(asset.bundleId);throw new ConflictException('Asset restoration queued: '+dep.id);}
      deps.push(asset.bundleId);
    }
    const key=randomUUID(),releaseId=randomUUID();
    const build=await this.deployment.build(m.id,releaseId,m,entries);
    await this.storage.exclusive(async()=>{
      const files=await this.storage.prepare(entries.filter(e=>e.type==='file'));
      await this.db.$transaction(async tx=>{
        await tx.game.upsert({
          where:{id:m.id},
          create:{id:m.id,title:m.title,description:m.description??'',tags:m.tags??[],maintenance:true,maintenanceReason:`正在部署 v${m.version}`},
          update:{title:m.title,description:m.description??'',tags:m.tags??[],maintenance:true,maintenanceReason:`正在部署 v${m.version}`},
        });
        await this.storage.record(tx,key,'release',m as unknown as Prisma.InputJsonValue,files);
        const r=await tx.release.create({data:{id:releaseId,gameId:m.id,version:m.version,manifest:m as unknown as Prisma.InputJsonValue,storageKey:key,bytes:BigInt(bytes),active:false}});
        await tx.assetDependency.createMany({data:deps.map(bundleId=>({releaseId:r.id,bundleId}))});
        await this.activity.syncAchievements(tx,m.id,m.version,m.achievements??[]);
        await tx.deployment.create({data:{gameId:m.id,releaseId,status:'deploying',imageTag:build.imageTag,imageDigest:build.imageDigest,protocolVersion:server.protocolVersion}});
        if(old) await this.activity.terminateReleaseSessions(tx,old.id);
      },{isolationLevel:'Serializable',timeout:30000});
    });
    let result:ControllerDeployResult;
    try { result=await this.deployment.deploy(m.id,releaseId,m.version,m); }
    catch(error){
      const message=error instanceof Error?error.message:'部署请求失败';
      await this.db.$transaction(async tx=>{
        await tx.deployment.update({where:{releaseId},data:{status:'recovery_required',lastError:message.slice(0,1000)}});
        await tx.game.update({where:{id:m.id},data:{maintenance:true,maintenanceReason:'部署结果未知，请管理员检查'}});
      });
      throw error;
    }
    if(result.ok){
      await this.db.$transaction(async tx=>{
        await tx.deployment.updateMany({where:{gameId:m.id,status:'active',releaseId:{not:releaseId}},data:{status:'superseded',stoppedAt:new Date()}});
        await tx.deployment.update({where:{releaseId},data:{status:'active',containerName:result.containerName,containerId:result.containerId,upstreamHost:result.upstreamHost,upstreamPort:result.upstreamPort,protocolVersion:result.protocolVersion,healthAt:new Date(result.healthAt),activatedAt:new Date(),lastError:null}});
        await tx.release.updateMany({where:{gameId:m.id,active:true,id:{not:releaseId}},data:{active:false}});
        await tx.release.update({where:{id:releaseId},data:{active:true}});
        await tx.game.update({where:{id:m.id},data:{maintenance:false,maintenanceReason:null}});
      },{isolationLevel:'Serializable',timeout:30000});
      return {id:m.id,version:m.version,title:m.title,bytes};
    }
    await this.db.$transaction(async tx=>{
      await tx.deployment.update({where:{releaseId},data:{status:result.previousServing?'failed':'recovery_required',lastError:result.error.slice(0,1000),stoppedAt:new Date()}});
      if(result.previousServing) await tx.game.update({where:{id:m.id},data:{maintenance:false,maintenanceReason:null}});
      else await tx.game.update({where:{id:m.id},data:{maintenance:true,maintenanceReason:'新版本部署失败，旧服务未能恢复'}});
    });
    throw apiError(result.previousServing?409:503,result.previousServing?'DEPLOYMENT_FAILED':'RECOVERY_REQUIRED',`${result.previousServing?'新版本部署失败，已恢复旧版本':'新版本部署失败，旧服务未能恢复'}：${result.error.slice(0,300)}`);
  }
  async file(id:string,version:string,path:string,host:string|undefined) {
    if(!GAME_ID_PATTERN.test(id)||host!==new URL(runtimeOrigin(id)).host) throw new NotFoundException();
    try{safePath(path);}catch{throw new NotFoundException();}
    if(!path.startsWith('client/')&&!path.startsWith('assets/')&&!(path.startsWith('metadata/')&&images.has(extname(path).toLowerCase()))) throw new NotFoundException();
    return this.storage.exclusive(async()=>{
    const release=await this.db.release.findUnique({where:{gameId_version:{gameId:id,version}}});
    if(!release) throw new NotFoundException();
    const manifest=release.manifest as unknown as Manifest;
    if(manifest.mode!=='singleplayer'&&!release.active) throw new NotFoundException();
    await this.storage.adopt(release.storageKey,release.manifest);
    let key=release.storageKey,relative=path;
    if(path.startsWith('assets/')){
      const [,assetId,assetVersion,...rest]=path.split('/');
      const asset=await this.db.assetVersion.findUnique({where:{id_version:{id:assetId!,version:assetVersion!}}});
      if(!asset||!rest.length||!await this.db.assetDependency.findUnique({where:{releaseId_bundleId:{releaseId:release.id,bundleId:asset.bundleId}}}))throw new NotFoundException();
      key=asset.bundleId;relative='files/'+rest.join('/');
    }
    const data=await this.storage.read(key,relative);if(!data)throw new NotFoundException();
    return {data,length:data.length,mime:mime[extname(path).toLowerCase()]??'application/octet-stream',engine:manifest.engine};
    });
  }
}

export function isGreater(next:string,previous:string) {
  const parse=(v:string)=>{const [base,pre]=v.split('+')[0]!.split(/-(.*)/s);return {base:base!.split('.').map(BigInt),pre:pre?.split('.')};};
  const a=parse(next),b=parse(previous);
  for(let i=0;i<3;i++){if(a.base[i]!!==b.base[i]!)return a.base[i]!>b.base[i]!;}
  if(!a.pre||!b.pre)return !a.pre&&!!b.pre;
  for(let i=0;i<Math.max(a.pre.length,b.pre.length);i++){
    const x=a.pre[i],y=b.pre[i];if(x===y)continue;if(x===undefined)return false;if(y===undefined)return true;
    const nx=/^\d+$/.test(x),ny=/^\d+$/.test(y);if(nx&&ny)return BigInt(x)>BigInt(y);if(nx!==ny)return !nx;return x>y;
  }return false;
}
