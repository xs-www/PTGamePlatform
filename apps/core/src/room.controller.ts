// @static-doc
// 作用：M4 房间 HTTP 入口：游戏 Bearer 会话的房间创建/加入/离开/查询与一次性 WS 票据。
//
// ## 契约与约束
// - 所有入口要求 SDK Bearer 与属于该游戏运行 origin 的 Origin 头；不接受门户 cookie 管理房间。
// - 加入只接收邀请码，不暴露房间枚举；成员操作后同步广播 room.state 或关闭连接。
// @end-static-doc

import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { ActivityService } from './activity.service';
import { apiError } from './api-error';
import { RealtimeService } from './realtime.service';
import { RoomsService } from './rooms.service';
import { runtimeOrigin } from './runtime-origin';

@Controller()
export class RoomController {
  constructor(
    @Inject(ActivityService) private readonly activity: ActivityService,
    @Inject(RoomsService) private readonly rooms: RoomsService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  private async authenticate(req: IncomingMessage) {
    const auth = await this.activity.authenticate(req);
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (!origin || origin !== runtimeOrigin(auth.context.gameId)) {
      throw apiError(403, 'FORBIDDEN', '游戏请求来源不受信任');
    }
    this.activity.requireCapability(auth, 'rooms');
    this.activity.requireCapability(auth, 'realtime');
    return auth;
  }

  @Post('rooms')
  @HttpCode(200)
  async create(@Req() req: IncomingMessage, @Body() body: { stage?: unknown }) {
    const auth = await this.authenticate(req);
    const room = await this.rooms.createRoom(auth, body ?? {});
    return this.rooms.roomInfo(room.roomId, this.realtime.online(room.roomId));
  }

  @Post('rooms/join')
  @HttpCode(200)
  async join(@Req() req: IncomingMessage, @Body() body: { code?: unknown }) {
    const auth = await this.authenticate(req);
    if (typeof body?.code !== 'string') throw new BadRequestException('缺少邀请码');
    const room = await this.rooms.joinRoom(auth, body.code);
    await this.realtime.broadcastRoomState(room.roomId);
    return this.rooms.roomInfo(room.roomId, this.realtime.online(room.roomId));
  }

  @Get('rooms/:id')
  async get(@Req() req: IncomingMessage, @Param('id') id: string) {
    const auth = await this.authenticate(req);
    return this.rooms.roomForMember(auth, id, this.realtime.online(id));
  }

  @Post('rooms/:id/leave')
  @HttpCode(200)
  async leave(@Req() req: IncomingMessage, @Param('id') id: string) {
    const auth = await this.authenticate(req);
    const result = await this.rooms.leaveRoom(auth, id);
    if (result.left) await this.realtime.afterLeave(id, auth.context.player.id, result.closed);
    return result;
  }

  @Post('ws-ticket')
  @HttpCode(200)
  async wsTicket(@Req() req: IncomingMessage, @Body() body: { roomId?: unknown }) {
    const auth = await this.authenticate(req);
    if (typeof body?.roomId !== 'string') throw new BadRequestException('缺少房间 ID');
    return this.rooms.createWsTicket(auth, body.roomId);
  }
}
