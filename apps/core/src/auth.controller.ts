// @static-doc
// 作用：账号 HTTP 入口：me/register/login/logout/profile/password 路由转发到 AuthService。
// @end-static-doc

import { Body, Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}
  @Get('me') async me(@Req() req: IncomingMessage) { return { user: await this.auth.current(req) }; }
  @Post('register') async register(@Body() body: Parameters<AuthService['register']>[0], @Req() req: IncomingMessage, @Res({passthrough:true}) res: ServerResponse) { return {user:await this.auth.register(body,req,res)}; }
  @Post('login') async login(@Body() body: Parameters<AuthService['login']>[0], @Req() req: IncomingMessage, @Res({passthrough:true}) res: ServerResponse) { return {user:await this.auth.login(body,req,res)}; }
  @Post('logout') async logout(@Req() req: IncomingMessage,@Res({passthrough:true}) res: ServerResponse) { return this.auth.logout(req,res); }
  @Post('profile') async profile(@Body() body:Parameters<AuthService['profile']>[0],@Req() req:IncomingMessage){return {user:await this.auth.profile(body,req)};}
  @Post('password') async password(@Body() body:Parameters<AuthService['changePassword']>[0],@Req() req:IncomingMessage,@Res({passthrough:true}) res:ServerResponse){return {user:await this.auth.changePassword(body,req,res)};}
}
