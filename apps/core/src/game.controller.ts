import { BadRequestException, Body, Controller, Get, HttpException, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { AuthService, assertMutationOrigin } from './auth.service';
import { GameService } from './game.service';
import { MAX_ZIP } from './zip';

@Controller()
export class GameController {
  private receiving=false;
  constructor(@Inject(AuthService) private readonly auth:AuthService,@Inject(GameService) private readonly games:GameService){}
  @Get('games') async list(@Req() req:IncomingMessage) {const user=await this.auth.require(req);return {games:await this.games.list(user.id)};}
  @Post('games/:id/favorite') async favorite(@Req() req:IncomingMessage,@Param('id') id:string,@Body() body:{enabled?:unknown}){
    assertMutationOrigin(req); const user=await this.auth.require(req); if(typeof body?.enabled!=='boolean')throw new BadRequestException('无效收藏状态');return this.games.favorite(user.id,id,body.enabled);
  }
  @Post('admin/releases') async upload(@Req() req:IncomingMessage) {
    assertMutationOrigin(req);await this.auth.require(req,true);
    if(req.headers['content-type']?.split(';')[0]!=='application/zip')throw new BadRequestException('需要 ZIP 文件');
    if(this.receiving)throw new HttpException('另一个上传正在进行',429);
    const claimed=Number(req.headers['content-length']??0);if(claimed>MAX_ZIP)throw new HttpException('上传超过100 MiB',413);
    this.receiving=true;
    try{
      const chunks:Buffer[]=[];let total=0;
      for await(const chunk of req){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);total+=data.length;if(total>MAX_ZIP)throw new HttpException('上传超过100 MiB',413);chunks.push(data);}
      if(!total)throw new BadRequestException('空文件');return await this.games.publish(Buffer.concat(chunks,total));
    }finally{this.receiving=false;}
  }
  @Get('runtime/:id/:version/*file') async runtime(@Req() req:IncomingMessage,@Res() res:ServerResponse,@Param('id') id:string,@Param('version') version:string,@Param('file') file:string|string[]) {
    const path=Array.isArray(file)?file.join('/'):file;
    const result=await this.games.file(id,version,path,req.headers.host);
    const ancestors=(process.env.PORTAL_ORIGINS??'http://localhost:28600,http://127.0.0.1:28600,http://localhost:5173,http://127.0.0.1:5173').split(',').map(v=>new URL(v.trim()).origin).join(' ');
    res.setHeader('Content-Type',result.mime);res.setHeader('Content-Length',result.length);
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cache-Control','public, max-age=31536000, immutable');
    res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors ${ancestors}`);
    const stream=createReadStream(result.full);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }
}
