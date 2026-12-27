// @static-doc
// 作用：M3 SDK HTTP 入口：票据兑换、心跳/结束、成就以及 SDK 浏览器 bundle 输出。
//
// ## 契约与约束
// - exchange 从 Origin 头校验票据的目的 origin；心跳/结束同时支持门户 cookie 与 SDK Bearer。
// - sdk/browser.js 与 sdk/cocos.js 每次从构建产物读取并 no-store 返回。
// @end-static-doc

import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { ActivityService } from './activity.service';
import { AuthService, assertMutationOrigin } from './auth.service';
import { apiError } from './api-error';

@Controller()
export class SdkController {
  constructor(
    @Inject(ActivityService) private readonly activity: ActivityService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Post('launch/exchange')
  @HttpCode(200)
  async exchange(@Req() req: IncomingMessage, @Body() body: { ticket?: unknown; sessionId?: unknown }) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    return this.activity.exchange(body?.ticket, body?.sessionId, origin);
  }

  private hasBearer(req: IncomingMessage) {
    return typeof req.headers.authorization === 'string' && /^Bearer\s+/i.test(req.headers.authorization);
  }

  @Post('play-sessions/:id/heartbeat')
  @HttpCode(200)
  async heartbeat(
    @Req() req: IncomingMessage,
    @Param('id') id: string,
    @Body() body: { foreground?: unknown },
  ) {
    if (typeof body?.foreground !== 'boolean') throw new BadRequestException('foreground 必须为布尔值');
    if (this.hasBearer(req)) return this.activity.heartbeatForSdk(req, id, body.foreground);
    assertMutationOrigin(req);
    const user = await this.auth.require(req);
    return this.activity.heartbeat(user.id, id, body.foreground);
  }

  @Post('play-sessions/:id/end')
  @HttpCode(200)
  async end(@Req() req: IncomingMessage, @Param('id') id: string) {
    if (this.hasBearer(req)) return this.activity.endForSdk(req, id);
    assertMutationOrigin(req);
    const user = await this.auth.require(req);
    return this.activity.end(user.id, id);
  }

  @Post('achievements/:id/unlock')
  @HttpCode(200)
  async unlock(@Req() req: IncomingMessage, @Param('id') id: string) {
    const context = await this.activity.authenticate(req);
    return this.activity.unlock(context, id);
  }

  @Get('achievements')
  async sdkAchievements(@Req() req: IncomingMessage) {
    const context = await this.activity.authenticate(req);
    this.activity.requireCapability(context, 'achievements');
    return { achievements: (await this.activity.summary(context.context.player.id, context.context.gameId)).achievements };
  }

  @Get('games/:id/activity')
  async summary(@Req() req: IncomingMessage, @Param('id') id: string) {
    const user = await this.auth.require(req);
    return this.activity.summary(user.id, id);
  }

  @Get('games/:id/achievements')
  async achievements(@Req() req: IncomingMessage, @Param('id') id: string) {
    const user = await this.auth.require(req);
    return { achievements: (await this.activity.summary(user.id, id)).achievements };
  }

  @Get('sdk/browser.js')
  browserSdk(@Res() res: ServerResponse) {
    return this.sendSdk(res, resolve(__dirname, '../../../packages/sdk/dist/index.js'));
  }

  @Get('sdk/cocos.js')
  cocosSdk(@Res() res: ServerResponse) {
    return this.sendSdk(res, resolve(__dirname, '../../../packages/cocos-adapter/dist/index.js'));
  }

  private async sendSdk(res: ServerResponse, path: string) {
    let data: Buffer;
    try {
      data = await readFile(path);
    } catch {
      throw apiError(404, 'SDK_BUILD_MISSING', 'SDK 构建产物不存在，请先运行 pnpm build');
    }
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', data.length);
    res.end(data);
  }
}
