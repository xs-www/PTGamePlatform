import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rename, rm, stat } from 'node:fs/promises';
import { resolve, dirname, extname, join } from 'node:path';
import { DbService } from './db.service';
import { readZip, safePath } from './zip';

export type Manifest = {id:string;version:string;title:string;description?:string;engine:string;mode:string;cover:string;screenshots?:string[];tags?:string[];client:{entry:string;devices:string[];launchModes:string[];orientation?:string};assets?:unknown[];capabilities?:unknown[]};
const requireFromHere=createRequire(__filename);
const {preflightRelease}=requireFromHere(resolve(__dirname,'../../../packages/contracts/src/validate.mjs')) as {preflightRelease(manifest:unknown,entries:unknown[]):{bytes:number}};
const images = new Set(['.png','.jpg','.jpeg','.webp','.gif','.avif']);
const slugPattern=/^[a-z][a-z0-9-]{2,47}$/;
const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.avif':'image/avif','.svg':'image/svg+xml','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.mp4':'video/mp4','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8'};
export function runtimeOrigin(id:string) {
  if(!slugPattern.test(id)) throw new Error('Invalid game id');
  const scheme=process.env.GAME_SCHEME??'http', domain=process.env.GAME_DOMAIN_SUFFIX??'localhost', port=process.env.GAME_PORT??'28601';
  return `${scheme}://${id}.${domain}${port?`:${port}`:''}`;
}
const assetUrl=(m:Manifest,path:string)=>`${runtimeOrigin(m.id)}/api/v1/runtime/${m.id}/${encodeURIComponent(m.version)}/${path.split('/').map(encodeURIComponent).join('/')}`;
const root=()=>resolve(process.env.GAME_DATA_ROOT??resolve(__dirname,'../../../.data/games'));

@Injectable()
export class GameService {
  private publishing=false;
  constructor(@Inject(DbService) private readonly db:DbService) {}
  async list(userId:string) {
    const games=await this.db.game.findMany({where:{releases:{some:{active:true}}},orderBy:{updatedAt:'desc'},include:{releases:{where:{active:true},take:1},favorites:{where:{userId},select:{userId:true}}}});
    return games.flatMap(g=>g.releases.map(release=>{
      const manifest=release.manifest as unknown as Manifest;
      return {id:g.id,title:g.title,description:g.description,tags:g.tags,version:release.version,engine:manifest.engine,mode:manifest.mode,devices:manifest.client.devices,orientation:manifest.client.orientation??'any',launchModes:manifest.client.launchModes,cover:assetUrl(manifest,manifest.cover),screenshots:(manifest.screenshots??[]).map(p=>assetUrl(manifest,p)),entry:assetUrl(manifest,manifest.client.entry),favorite:g.favorites.length>0,updatedAt:g.updatedAt.toISOString()};
    }));
  }
  async favorite(userId:string,id:string,enabled:boolean) {
    if(!slugPattern.test(id)||!await this.db.game.findUnique({where:{id}})) throw new NotFoundException('游戏不存在');
    if(enabled) await this.db.favorite.upsert({where:{userId_gameId:{userId,gameId:id}},create:{userId,gameId:id},update:{}});
    else await this.db.favorite.deleteMany({where:{userId,gameId:id}});
    return {favorite:enabled};
  }
  async publish(zip:Buffer) {
    if(this.publishing) throw new ConflictException('有发布任务正在执行');
    this.publishing=true;
    try { return await this.install(zip); } finally {this.publishing=false;}
  }
  private async install(zip:Buffer) {
    let entries:ReturnType<typeof readZip>, m:Manifest, bytes:number;
    try {
      entries=readZip(zip);
      const file=entries.find(x=>x.path==='manifest.json'&&x.type==='file');
      if(!file||file.bytes>65536) throw new Error('缺少 manifest.json 或文件过大');
      const parsed:unknown=JSON.parse(file.data.toString('utf8'));
      ({bytes}=preflightRelease(parsed,entries)); m=parsed as Manifest;
      if(m.engine!=='html5'||m.mode!=='singleplayer'||m.assets?.length||m.capabilities?.length) throw new Error('M1 仅支持无公共素材/SDK 依赖的 HTML5 单机游戏');
      if(entries.some(e=>e.path!=='manifest.json'&&e.path!=='client'&&e.path!=='metadata'&&!e.path.startsWith('client/')&&!e.path.startsWith('metadata/'))) throw new Error('不支持的发行目录');
      for(const path of [m.cover,...(m.screenshots??[])]) if(!images.has(extname(path).toLowerCase())) throw new Error('封面和截图必须为常规位图');
      if(entries.find(e=>e.path===m.cover)!.bytes>2*1024*1024) throw new Error('封面超过2 MiB');
    }catch(error){throw new BadRequestException(error instanceof Error?error.message:'游戏包无效');}
    if(await this.db.release.findUnique({where:{gameId_version:{gameId:m.id,version:m.version}}})) throw new ConflictException('该版本已存在，不允许覆盖');
    // M1 only accepts first release or a greater SemVer. M2 adds player pinning and retention.
    const old=await this.db.release.findFirst({where:{gameId:m.id,active:true}});
    if(old&&!isGreater(m.version,old.version)) throw new ConflictException('新版本必须高于当前版本');
    const key=randomUUID(), base=root(), staging=join(base,`stage-${key}`), dest=join(base,key);
    await mkdir(base,{recursive:true}); await mkdir(staging,{mode:0o700});
    let moved=false;
    try {
      for(const e of entries){if(e.type!=='file')continue; const target=join(staging,...e.path.split('/')); await mkdir(dirname(target),{recursive:true}); await writeFile(target,e.data,{flag:'wx',mode:0o600});}
      await rename(staging,dest); moved=true;
      await this.db.$transaction(async tx=>{
        await tx.game.upsert({where:{id:m.id},create:{id:m.id,title:m.title,description:m.description??'',tags:m.tags??[]},update:{title:m.title,description:m.description??'',tags:m.tags??[]}});
        await tx.release.updateMany({where:{gameId:m.id,active:true},data:{active:false}});
        await tx.release.create({data:{gameId:m.id,version:m.version,manifest:m as unknown as Prisma.InputJsonValue,storageKey:key,bytes:BigInt(bytes),active:true}});
      },{isolationLevel:'Serializable'});
      return {id:m.id,version:m.version,title:m.title,bytes};
    }catch(error){await rm(moved?dest:staging,{recursive:true,force:true});throw error;}
  }
  async file(id:string,version:string,path:string,host:string|undefined) {
    if(!slugPattern.test(id)||host!==new URL(runtimeOrigin(id)).host) throw new NotFoundException();
    try{safePath(path);}catch{throw new NotFoundException();}
    if(!path.startsWith('client/')&&!(path.startsWith('metadata/')&&images.has(extname(path).toLowerCase()))) throw new NotFoundException();
    const release=await this.db.release.findUnique({where:{gameId_version:{gameId:id,version}}});
    if(!release) throw new NotFoundException();
    const full=join(root(),release.storageKey,...path.split('/'));
    const info=await stat(full).catch(()=>null); if(!info?.isFile()) throw new NotFoundException();
    return {full,length:info.size,mime:mime[extname(path).toLowerCase()]??'application/octet-stream'};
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
