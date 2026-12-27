// @static-doc
// 作用：游戏库、发行上传、版本下载与运行时文件 HTTP 入口（M1–M4）。
//
// ## 契约与约束
// - 运行时文件只按受检 Host 与受检相对路径返回；CSP frame-ancestors 只允许门户 origin。
// - launch 将当前登录用户传给 GameService 创建 PlaySession 与一次性启动票据。
// - Cocos 发行单独放宽 script-src 'unsafe-eval' 以运行 SystemJS；HTML5 不放开。
// - 运行时 CSP 的 connect-src 仅增加同 host 的 ws:// 与 wss://，供 M4 联机 WebSocket 使用。
// @end-static-doc

import { BadRequestException, Body, Controller, Get, HttpException, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService, assertMutationOrigin } from './auth.service';
import { GameService } from './game.service';
import { MAX_ZIP, writeZip } from './zip';
import { StorageService } from './storage.service';
import { AssetService } from './asset.service';

@Controller()
export class GameController {
  private receiving=false;
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(GameService) private readonly games:GameService,@Inject(StorageService) private readonly storage:StorageService,@Inject(AssetService) private readonly assets:AssetService){}
  @Get('games') async list(@Req() req:IncomingMessage) {const user=await this.auth.require(req);return {games:await this.games.list(user.id)};}
  @Post('games/:id/favorite') async favorite(@Req() req:IncomingMessage,@Param('id') id:string,@Body() body:{enabled?:unknown}){
    assertMutationOrigin(req); const user=await this.auth.require(req); if(typeof body?.enabled!=='boolean')throw new BadRequestException('无效收藏状态');return this.games.favorite(user.id,id,body.enabled);
  }
  @Post('admin/releases') async upload(@Req() req:IncomingMessage) {
    assertMutationOrigin(req);await this.auth.require(req,true);
    return this.receive(req,zip=>this.games.publish(zip));
  }
  @Post('admin/assets') async uploadAsset(@Req() req:IncomingMessage) {
    assertMutationOrigin(req);await this.auth.require(req,true);
    return this.receive(req,zip=>this.assets.publish(zip));
  }
  private async receive(req:IncomingMessage,publish:(zip:Buffer)=>Promise<unknown>){
    if(req.headers['content-type']?.split(';')[0]!=='application/zip')throw new BadRequestException('需要 ZIP 文件');
    if(this.receiving)throw new HttpException('另一个上传正在进行',429);
    const claimed=Number(req.headers['content-length']??0);if(claimed>MAX_ZIP)throw new HttpException('上传超过100 MiB',413);
    this.receiving=true;
    try{
      const chunks:Buffer[]=[];let total=0;
      for await(const chunk of req){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);total+=data.length;if(total>MAX_ZIP)throw new HttpException('上传超过100 MiB',413);chunks.push(data);}
      if(!total)throw new BadRequestException('空文件');return await publish(Buffer.concat(chunks,total));
    }finally{this.receiving=false;}
  }
  @Get('games/:id/versions') async versions(@Req() req:IncomingMessage,@Param('id') id:string){const u=await this.auth.require(req);return this.games.versions(u.id,id);}
  @Post('games/:id/pin') async pin(@Req() req:IncomingMessage,@Param('id') id:string,@Body() body:{version?:unknown}){
    assertMutationOrigin(req);const u=await this.auth.require(req);if(body?.version!==null&&typeof body?.version!=='string')throw new BadRequestException('Invalid version');return this.storage.pin(u.id,id,body.version);
  }
  @Post('games/:id/versions/:version/launch') async launch(@Req() req:IncomingMessage,@Param('id') id:string,@Param('version') version:string){assertMutationOrigin(req);const user=await this.auth.require(req);return this.games.launch(user,id,version);}
  @Get('games/:id/versions/:version/download') async download(@Req() req:IncomingMessage,@Res() res:ServerResponse,@Param('id') id:string,@Param('version') version:string){
    await this.auth.require(req);const files=await this.games.download(id,version);this.zipResponse(res,id,version,files);
  }
  @Get('assets') async assetList(@Req() req:IncomingMessage){await this.auth.require(req);return this.assets.list();}
  @Get('assets/:id/:version/download') async assetDownload(@Req() req:IncomingMessage,@Res() res:ServerResponse,@Param('id') id:string,@Param('version') version:string){await this.auth.require(req);this.zipResponse(res,id,version,await this.assets.download(id,version));}
  @Get('assets/:id/:version/preview') async preview(@Req() req:IncomingMessage,@Res() res:ServerResponse,@Param('id') id:string,@Param('version') version:string){
    await this.auth.require(req);const p=await this.assets.preview(id,version);res.setHeader('Content-Type',p.mime);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.end(p.data);
  }
  private zipResponse(res:ServerResponse,id:string,version:string,files:{path:string;data:Buffer}[]){
    const zip=writeZip(files);res.setHeader('Content-Type','application/zip');res.setHeader('Content-Disposition','attachment; filename="'+id+'-'+version+'.zip"');res.setHeader('Content-Length',zip.length);res.setHeader('Cache-Control','no-store');res.end(zip);
  }
  @Get('admin/storage') async stats(@Req() req:IncomingMessage){await this.auth.require(req,true);return this.storage.stats();}
  @Post('admin/storage/cleanup') async cleanup(@Req() req:IncomingMessage){assertMutationOrigin(req);await this.auth.require(req,true);return this.storage.cleanup();}
  @Get('runtime/:id/:version/*file') async runtime(@Req() req:IncomingMessage,@Res() res:ServerResponse,@Param('id') id:string,@Param('version') version:string,@Param('file') file:string|string[]) {
    const path=Array.isArray(file)?file.join('/'):file;
    const result=await this.games.file(id,version,path,req.headers.host);
    const ancestors=(process.env.PORTAL_ORIGINS??'http://localhost:28600,http://127.0.0.1:28600,http://localhost:5173,http://127.0.0.1:5173').split(',').map(v=>new URL(v.trim()).origin).join(' ');
    res.setHeader('Content-Type',result.mime);res.setHeader('Content-Length',result.length);
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cache-Control','public, max-age=31536000, immutable');
    const host=req.headers.host??'';
    res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' 'unsafe-inline' ${result.engine==='cocos'?"'unsafe-eval' ":''}'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' ws://${host} wss://${host}; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors ${ancestors}`);
    res.end(result.data);
  }
}
