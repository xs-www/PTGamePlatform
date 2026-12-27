// @static-doc
// 作用：公共素材包发布/下载/预览：校验 manifest、非执行扩展名与位图字节，复用 StorageService。
//
// ## 契约与约束
// - 只允许 files/ 下的非执行文件和已校验位图预览；素材版本不可覆盖。
// - 预览读取受路径与发布数据约束，响应由 GameController 加 no-sniff/沙箱 CSP。
// @end-static-doc

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { extname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { DbService } from './db.service';
import { StorageService } from './storage.service';
import { readZip, safePath } from './zip';

const schema=JSON.parse(readFileSync(resolve(__dirname,'../../../packages/contracts/manifest.schema.json'),'utf8'));
const versionPattern=new RegExp(schema.definitions.version.pattern);
const idPattern=/^[a-z][a-z0-9-]{2,47}$/;
const imageTypes=new Set(['.png','.jpg','.jpeg','.gif','.webp','.avif']);
const types=new Set([...imageTypes,'.mp3','.wav','.ogg','.json','.txt','.csv','.woff','.woff2','.ttf','.bin']);
function validImage(data:Buffer,extension:string){
  switch(extension){
    case '.png':return data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
    case '.jpg':case '.jpeg':return data.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
    case '.gif':return ['GIF87a','GIF89a'].includes(data.subarray(0,6).toString('ascii'));
    case '.webp':return data.subarray(0,4).toString('ascii')==='RIFF'&&data.subarray(8,12).toString('ascii')==='WEBP';
    case '.avif':return data.subarray(4,8).toString('ascii')==='ftyp'&&['avif','avis'].includes(data.subarray(8,12).toString('ascii'));
    default:return false;
  }
}
type AssetManifest={id:string;version:string;title:string;category:string;tags:string[];preview?:string};

@Injectable()
export class AssetService {
  constructor(@Inject(DbService) private readonly db:DbService,@Inject(StorageService) private readonly storage:StorageService){}
  async list(){
    return this.storage.exclusive(async()=>Promise.all((await this.db.assetVersion.findMany({orderBy:[{id:'asc'},{version:'desc'}],include:{bundle:{include:{_count:{select:{dependencies:true}}}}}})).map(async a=>({id:a.id,version:a.version,title:a.title,category:a.category,tags:a.tags,preview:a.preview,archiveState:a.bundle.archiveState,available:await this.storage.available(a.bundleId),references:a.bundle._count.dependencies}))));
  }
  async publish(zip:Buffer){
    return this.storage.exclusive(async()=>{
      let m:AssetManifest,files:ReturnType<typeof readZip>;
      try{
        files=readZip(zip).filter(e=>e.type==='file');
        const manifest=files.find(f=>f.path==='manifest.json');if(!manifest||manifest.bytes>65536)throw new Error('Missing asset manifest');
        const value=JSON.parse(manifest.data.toString('utf8')) as AssetManifest;
        if(!value||typeof value!=='object'||typeof value.id!=='string'||!idPattern.test(value.id)||typeof value.version!=='string'||value.version.length>128||!versionPattern.test(value.version)||typeof value.title!=='string'||!value.title.trim()||value.title.length>120||typeof value.category!=='string'||!value.category.trim()||value.category.length>80||!Array.isArray(value.tags)||value.tags.length>30||value.tags.some(t=>typeof t!=='string'||!t.trim()||t.length>40))throw new Error('Invalid asset manifest');
        if(Object.keys(value).some(k=>!['id','version','title','category','tags','preview'].includes(k)))throw new Error('Unknown asset manifest field');
        if(files.length<2||files.some(f=>f.path!=='manifest.json'&&(!f.path.startsWith('files/')||!types.has(extname(f.path).toLowerCase()))))throw new Error('Assets must be non-executable files beneath files/');
        for(const f of files){
          const ext=extname(f.path).toLowerCase();
          if(imageTypes.has(ext)&&!validImage(f.data,ext))throw new Error('Invalid image bytes: '+f.path);
          if(ext==='.json')JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(f.data));
        }
        if(value.preview!==undefined){safePath(value.preview);if(!value.preview.startsWith('files/')||!imageTypes.has(extname(value.preview).toLowerCase())||!files.some(f=>f.path===value.preview&&f.bytes<=2*1024*1024))throw new Error('Invalid asset preview');}
        m=value;
      }catch(e){throw new BadRequestException(e instanceof Error?e.message:'Invalid asset ZIP');}
      if(await this.db.assetVersion.findUnique({where:{id_version:{id:m.id,version:m.version}}}))throw new ConflictException('Asset version already exists');
      const key=randomUUID(),prepared=await this.storage.prepare(files);
      await this.db.$transaction(async tx=>{
        await this.storage.record(tx,key,'asset',m as unknown as Prisma.InputJsonValue,prepared);
        await tx.assetVersion.create({data:{...m,bundleId:key}});
      },{timeout:30000});
      return m;
    });
  }
  async download(id:string,version:string){
    return this.storage.exclusive(async()=>{
      const a=await this.db.assetVersion.findUnique({where:{id_version:{id,version}}});if(!a)throw new NotFoundException();
      if(!await this.storage.available(a.bundleId)){await this.storage.requestRestore(a.bundleId);throw new ConflictException('Asset restoration queued; retry later');}
      return this.storage.files(a.bundleId);
    });
  }
  async preview(id:string,version:string){
    return this.storage.exclusive(async()=>{
      const a=await this.db.assetVersion.findUnique({where:{id_version:{id,version}}});if(!a?.preview)throw new NotFoundException();
      const data=await this.storage.read(a.bundleId,a.preview);if(!data)throw new NotFoundException();
      const mime:Record<string,string>={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.avif':'image/avif'};
      return {data,mime:mime[extname(a.preview).toLowerCase()]!};
    });
  }
}
