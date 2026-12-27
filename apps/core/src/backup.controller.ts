// @static-doc
// 作用：备份 REST 入口：SDK Bearer 路由与门户 cookie 路由并列，输出原始字节或备份列表。
//
// ## 契约与约束
// - SDK 列表/下载从令牌派生 gameId 与玩家；门户路由要求登录并用 owner_user_id 过滤。
// - 上传路由只接受 Authorization: Bearer 的短期 uploadToken，不做 cookie 鉴权。
// @end-static-doc

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ActivityService } from './activity.service';
import { AuthService } from './auth.service';
import { BackupService } from './backup.service';
import { apiError } from './api-error';

@Controller()
export class BackupController {
  constructor(
    @Inject(BackupService) private readonly backups: BackupService,
    @Inject(ActivityService) private readonly activity: ActivityService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private sourceId(value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !value) throw apiError(400, 'INVALID_REQUEST', '无效的备份源');
    return value;
  }

  @Post('backups')
  @HttpCode(200)
  async create(@Req() req: IncomingMessage, @Body() body: { sourceId?: unknown; notes?: unknown }) {
    const context = await this.activity.authenticate(req);
    return this.backups.create(context, body ?? {});
  }

  @Put('backups/:id/content')
  @HttpCode(200)
  upload(@Req() req: IncomingMessage, @Param('id') id: string) {
    return this.backups.upload(id, req);
  }

  @Get('backups')
  async list(@Req() req: IncomingMessage, @Query('sourceId') sourceId?: unknown) {
    const context = await this.activity.authenticate(req);
    return { backups: await this.backups.listForSdk(context, this.sourceId(sourceId)) };
  }

  @Get('backups/:id/content')
  async content(@Req() req: IncomingMessage, @Res() res: ServerResponse, @Param('id') id: string) {
    const context = await this.activity.authenticate(req);
    const { backup, data } = await this.backups.downloadForSdk(context, id);
    this.send(res, backup.id, data);
  }

  @Get('games/:id/backups')
  async portalList(@Req() req: IncomingMessage, @Param('id') gameId: string, @Query('sourceId') sourceId?: unknown) {
    const user = await this.auth.require(req);
    return { backups: await this.backups.listForPortal(user.id, gameId, this.sourceId(sourceId)) };
  }

  @Get('games/:id/backups/:backupId/content')
  async portalContent(
    @Req() req: IncomingMessage,
    @Res() res: ServerResponse,
    @Param('id') gameId: string,
    @Param('backupId') backupId: string,
  ) {
    const user = await this.auth.require(req);
    const { backup, data } = await this.backups.downloadForPortal(user.id, gameId, backupId);
    this.send(res, backup.id, data);
  }

  private send(res: ServerResponse, id: string, data: Buffer) {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', data.length);
    res.setHeader('Content-Disposition', `attachment; filename="gameplatform-backup-${id}.bin"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.end(data);
  }
}
