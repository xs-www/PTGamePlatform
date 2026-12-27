// @static-doc
// 作用：M4 WebSocket 网关：一次性连接票据认证、成员级广播、消息序号/限额、断线重连提醒与版本失效。
//
// ## 契约与约束
// - WS 首帧只接受 gp.v1/auth 的一次性票据；认证前不加入房间，也不信任 Origin 以外的任何客户端字段。
// - 服务器始终重写 senderId/seq/sentAt；消息不落库、不重放，客户端需在重连后自行同步游戏状态。
// - 房间若因版本升级关闭，立即发送 room.closed(reason=RELEASE_CHANGED) 并断开连接；每条消息仍复核 DB。
// - 每个房间/用户只保留一条有效连接；重复连接替换旧连接，重连窗口内座位与房主身份保留。
// @end-static-doc

import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { HttpException } from '@nestjs/common';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { RoomsService, type WsPrincipal } from './rooms.service';

export const WS_PROTOCOL = 'gp.v1';
const WS_PATH = '/api/v1/ws';
const MAX_FRAME_BYTES = 131072;
const ms = (name: string, fallback: number, minimum: number) => {
  const parsed = Number(process.env[name]);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  return Math.round(Math.max(minimum, value) * 1000);
};

type Phase = 'auth' | 'ready' | 'closed';

type Connection = {
  ws: WebSocket;
  origin: string;
  phase: Phase;
  alive: boolean;
  authTimer?: ReturnType<typeof setTimeout>;
  chain: Promise<void>;
  roomId?: string;
  userId?: string;
  displayName?: string;
  gameId?: string;
  releaseId?: string;
  reconnectSeconds?: number;
  maxMessageBytes?: number;
  messagesPerSecond?: number;
};

type ApiFailure = { code: string; message: string; status?: number };

function failure(error: unknown): ApiFailure {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (response && typeof response === 'object') {
      const value = response as { code?: unknown; message?: unknown };
      return {
        code: typeof value.code === 'string' ? value.code : `HTTP_${error.getStatus()}`,
        message: typeof value.message === 'string' ? value.message : '请求失败',
        status: error.getStatus(),
      };
    }
  }
  return { code: 'INTERNAL_ERROR', message: '实时服务暂时不可用' };
}

function memberKey(roomId: string, userId: string) {
  return `${roomId}:${userId}`;
}

@Injectable()
export class RealtimeService implements OnApplicationBootstrap, OnModuleDestroy {
  private wss?: WebSocketServer;
  private server?: Server;
  private upgradeListener?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  private readonly connections = new Set<Connection>();
  private readonly byMember = new Map<string, Connection>();
  private readonly expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly nextSeq = new Map<string, number>();
  private readonly rateWindows = new Map<string, number[]>();
  private pingTimer?: ReturnType<typeof setInterval>;
  private shuttingDown = false;

  constructor(
    @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost,
    @Inject(RoomsService) private readonly rooms: RoomsService,
  ) {}

  async onApplicationBootstrap() {
    if (this.wss) return;
    await this.rooms.closeOpenRoomsOnStartup();
    this.server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
    this.upgradeListener = (req, socket, head) => this.upgrade(req, socket, head);
    this.server.on('upgrade', this.upgradeListener);
    this.pingTimer = setInterval(() => this.ping(), ms('WS_HEARTBEAT_SECONDS', 30, 5));
    this.pingTimer.unref?.();
  }

  async onModuleDestroy() {
    this.shuttingDown = true;
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const timer of this.expiryTimers.values()) clearTimeout(timer);
    this.expiryTimers.clear();
    for (const connection of this.connections) {
      connection.phase = 'closed';
      connection.ws.terminate();
    }
    this.connections.clear();
    this.byMember.clear();
    if (this.server && this.upgradeListener) this.server.off('upgrade', this.upgradeListener);
    await new Promise<void>(resolve => {
      if (!this.wss) return resolve();
      this.wss.close(() => resolve());
    });
  }

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== WS_PATH || !this.wss) {
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, ws => this.accept(ws, req));
  }

  private accept(ws: WebSocket, req: IncomingMessage) {
    const header = req.headers.origin;
    const origin = typeof header === 'string' ? header : Array.isArray(header) ? header[0] ?? '' : '';
    const connection: Connection = { ws, origin, phase: 'auth', alive: true, chain: Promise.resolve() };
    this.connections.add(connection);
    connection.authTimer = setTimeout(() => {
      this.rejectAuth(connection, { code: 'WS_AUTH_TIMEOUT', message: '等待实时连接认证超时' }, 4408);
    }, ms('WS_AUTH_TIMEOUT_SECONDS', 5, 1));
    connection.authTimer.unref?.();
    ws.on('pong', () => {
      connection.alive = true;
    });
    ws.on('message', (data: RawData, isBinary: boolean) => {
      connection.chain = connection.chain
        .then(() => this.onMessage(connection, data, isBinary))
        .catch(error => {
          console.error('Realtime message:', failure(error).code);
          if (connection.phase !== 'closed') {
            connection.ws.close(1011, 'REALTIME_ERROR');
          }
        });
    });
    ws.on('close', () => void this.onClose(connection));
    ws.on('error', () => {
      // A close event carries the presence transition; never log client payloads or tickets.
    });
  }

  private send(connection: Connection, value: unknown, callback?: (error?: Error) => void) {
    if (connection.ws.readyState !== WebSocket.OPEN) return;
    connection.ws.send(JSON.stringify(value), error => callback?.(error));
  }

  private sendTyped(connection: Connection, type: string, payload: unknown, requestId?: string) {
    this.send(connection, {
      protocol: WS_PROTOCOL,
      type,
      ...(requestId ? { requestId } : {}),
      payload,
    });
  }

  private rejectAuth(connection: Connection, error: ApiFailure, closeCode = 4403) {
    if (connection.phase !== 'auth') return;
    connection.phase = 'closed';
    if (connection.authTimer) clearTimeout(connection.authTimer);
    connection.authTimer = undefined;
    if (connection.ws.readyState === WebSocket.OPEN) {
      connection.ws.send(
        JSON.stringify({ protocol: WS_PROTOCOL, type: 'auth.error', payload: { code: error.code, message: error.message } }),
        () => connection.ws.close(closeCode, error.code.slice(0, 100)),
      );
    } else {
      connection.ws.close(closeCode, error.code.slice(0, 100));
    }
  }

  private async onMessage(connection: Connection, data: RawData, isBinary: boolean) {
    if (connection.phase === 'closed') return;
    if (isBinary) {
      if (connection.phase === 'auth') this.rejectAuth(connection, { code: 'INVALID_FRAME', message: '实时协议只接受文本帧' }, 4400);
      else connection.ws.close(1003, 'TEXT_ONLY');
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(data.toString());
    } catch {
      if (connection.phase === 'auth') this.rejectAuth(connection, { code: 'INVALID_FRAME', message: '实时协议帧无效' }, 4400);
      else connection.ws.close(1007, 'INVALID_JSON');
      return;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      if (connection.phase === 'auth') this.rejectAuth(connection, { code: 'INVALID_FRAME', message: '实时协议帧无效' }, 4400);
      else connection.ws.close(1008, 'INVALID_PROTOCOL');
      return;
    }
    const frame = value as Record<string, unknown>;
    if (frame.protocol !== WS_PROTOCOL) {
      if (connection.phase === 'auth') this.rejectAuth(connection, { code: 'INVALID_PROTOCOL', message: '实时协议版本不受支持' }, 4400);
      else connection.ws.close(1008, 'INVALID_PROTOCOL');
      return;
    }
    if (connection.phase === 'auth') {
      if (frame.type !== 'auth') {
        this.rejectAuth(connection, { code: 'AUTH_REQUIRED', message: '首帧必须提交一次性连接票据' }, 4401);
        return;
      }
      await this.authenticate(connection, frame.ticket);
      return;
    }
    if (frame.type !== 'relay') {
      connection.ws.close(1008, 'INVALID_PROTOCOL');
      return;
    }
    await this.relay(connection, frame);
  }

  private async authenticate(connection: Connection, ticket: unknown) {
    let principal: WsPrincipal;
    try {
      principal = await this.rooms.consumeWsTicket(ticket, connection.origin);
    } catch (error) {
      const detail = failure(error);
      const closeCode = detail.status === 403 ? 4403 : detail.status === 409 ? 4409 : 4401;
      this.rejectAuth(connection, detail, closeCode);
      return;
    }
    if (connection.phase !== 'auth') return;
    if (connection.authTimer) clearTimeout(connection.authTimer);
    connection.authTimer = undefined;
    connection.phase = 'ready';
    connection.roomId = principal.roomId;
    connection.userId = principal.userId;
    connection.displayName = principal.displayName;
    connection.gameId = principal.gameId;
    connection.releaseId = principal.releaseId;
    connection.reconnectSeconds = principal.reconnectSeconds;
    connection.maxMessageBytes = principal.maxMessageBytes;
    connection.messagesPerSecond = principal.messagesPerSecond;

    const key = memberKey(principal.roomId, principal.userId);
    const previous = this.byMember.get(key);
    this.byMember.set(key, connection);
    const timer = this.expiryTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(key);
    }
    if (previous && previous !== connection) previous.ws.close(4001, 'REPLACED');
    await this.broadcastRoomState(principal.roomId);
  }

  private async relay(connection: Connection, frame: Record<string, unknown>) {
    if (
      !connection.roomId ||
      !connection.userId ||
      !connection.releaseId ||
      connection.maxMessageBytes === undefined ||
      connection.messagesPerSecond === undefined
    ) {
      connection.ws.close(1011, 'NOT_AUTHENTICATED');
      return;
    }
    const requestId = typeof frame.requestId === 'string' && frame.requestId.length <= 120 ? frame.requestId : '';
    const body = frame.payload;
    if (
      !requestId ||
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      typeof (body as Record<string, unknown>).type !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test((body as { type: string }).type)
    ) {
      this.sendTyped(connection, 'relay.error', { code: 'INVALID_REQUEST', message: '实时消息格式无效' }, requestId);
      return;
    }
    const typed = body as { type: string; payload?: unknown };
    const payload = typed.payload === undefined ? null : typed.payload;
    const size = Buffer.byteLength(JSON.stringify({ type: typed.type, payload }), 'utf8');
    if (size > connection.maxMessageBytes) {
      this.sendTyped(
        connection,
        'relay.error',
        { code: 'MESSAGE_TOO_LARGE', message: `单条消息不能超过 ${connection.maxMessageBytes} 字节` },
        requestId,
      );
      return;
    }
    const key = memberKey(connection.roomId, connection.userId);
    const now = Date.now();
    const window = (this.rateWindows.get(key) ?? []).filter(timestamp => timestamp > now - 1000);
    if (window.length >= connection.messagesPerSecond) {
      this.rateWindows.set(key, window);
      this.sendTyped(
        connection,
        'relay.error',
        { code: 'RATE_LIMITED', message: '消息发送过于频繁，请稍后重试' },
        requestId,
      );
      return;
    }
    window.push(now);
    this.rateWindows.set(key, window);
    try {
      if (!(await this.rooms.canRelay(connection.roomId, connection.userId, connection.releaseId))) {
        this.closeRoomConnections(connection.roomId, 'RELEASE_CHANGED');
        return;
      }
    } catch {
      connection.ws.close(1011, 'REALTIME_UNAVAILABLE');
      return;
    }
    const sentAt = new Date().toISOString();
    const seq = this.nextSeq.get(connection.roomId) ?? 1;
    this.nextSeq.set(connection.roomId, seq + 1);
    const message = {
      roomId: connection.roomId,
      seq,
      senderId: connection.userId,
      senderName: connection.displayName ?? '',
      type: typed.type,
      payload,
      sentAt,
    };
    for (const target of this.byMember.values()) {
      if (target.roomId === connection.roomId && target.phase === 'ready') {
        this.sendTyped(target, 'room.message', message);
      }
    }
    this.sendTyped(connection, 'relay.ack', { seq, sentAt }, requestId);
  }

  private readyForRoom(roomId: string) {
    return [...this.byMember.values()].filter(connection => connection.roomId === roomId && connection.phase === 'ready');
  }

  online(roomId: string) {
    return new Set(this.readyForRoom(roomId).flatMap(connection => (connection.userId ? [connection.userId] : [])));
  }

  async broadcastRoomState(roomId: string) {
    const targets = this.readyForRoom(roomId);
    if (!targets.length) return;
    try {
      const info = await this.rooms.roomInfo(roomId, this.online(roomId));
      if (info.state === 'closed') {
        this.closeRoomConnections(roomId, info.closedReason ?? 'ROOM_CLOSED');
        return;
      }
      const serialized = JSON.stringify({ protocol: WS_PROTOCOL, type: 'room.state', payload: info });
      for (const target of targets) {
        if (target.ws.readyState === WebSocket.OPEN) target.ws.send(serialized);
      }
    } catch (error) {
      console.error('Realtime room state:', failure(error).code);
    }
  }

  private closeRoomConnections(roomId: string, reason: string) {
    const targets = this.readyForRoom(roomId);
    for (const target of targets) {
      if (!target.userId) continue;
      const key = memberKey(roomId, target.userId);
      if (this.byMember.get(key) === target) this.byMember.delete(key);
      const timer = this.expiryTimers.get(key);
      if (timer) {
        clearTimeout(timer);
        this.expiryTimers.delete(key);
      }
      target.phase = 'closed';
      this.send(
        target,
        { protocol: WS_PROTOCOL, type: 'room.closed', payload: { roomId, reason } },
        () => target.ws.close(4002, 'ROOM_CLOSED'),
      );
    }
    this.nextSeq.delete(roomId);
    for (const key of this.rateWindows.keys()) if (key.startsWith(`${roomId}:`)) this.rateWindows.delete(key);
  }

  async releaseChanged(gameId: string) {
    const roomIds = new Set<string>();
    for (const connection of this.byMember.values()) {
      if (connection.gameId === gameId && connection.roomId) roomIds.add(connection.roomId);
    }
    for (const roomId of roomIds) this.closeRoomConnections(roomId, 'RELEASE_CHANGED');
  }

  async afterLeave(roomId: string, userId: string, closed: boolean) {
    const key = memberKey(roomId, userId);
    const connection = this.byMember.get(key);
    if (connection) {
      this.byMember.delete(key);
      const timer = this.expiryTimers.get(key);
      if (timer) {
        clearTimeout(timer);
        this.expiryTimers.delete(key);
      }
      connection.phase = 'closed';
      connection.ws.close(4000, 'LEFT');
    }
    if (closed) {
      this.closeRoomConnections(roomId, 'EMPTY');
    } else {
      await this.broadcastRoomState(roomId);
    }
  }

  private scheduleExpiry(roomId: string, userId: string, reconnectSeconds: number) {
    const key = memberKey(roomId, userId);
    const existing = this.expiryTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => void this.expireMember(roomId, userId), reconnectSeconds * 1000 + 50);
    timer.unref?.();
    this.expiryTimers.set(key, timer);
  }

  private async expireMember(roomId: string, userId: string) {
    if (this.shuttingDown) return;
    const key = memberKey(roomId, userId);
    this.expiryTimers.delete(key);
    if (this.byMember.has(key)) return;
    try {
      const result = await this.rooms.expireDisconnected(roomId, userId);
      if (!result.changed) return;
      if (result.closed) {
        this.closeRoomConnections(roomId, 'EMPTY');
      } else {
        await this.broadcastRoomState(roomId);
      }
    } catch (error) {
      console.error('Realtime expiry:', failure(error).code);
    }
  }

  private async onClose(connection: Connection) {
    if (connection.authTimer) clearTimeout(connection.authTimer);
    connection.authTimer = undefined;
    this.connections.delete(connection);
    if (this.shuttingDown || connection.phase !== 'ready' || !connection.roomId || !connection.userId) return;
    const roomId = connection.roomId;
    const userId = connection.userId;
    const key = memberKey(roomId, userId);
    if (this.byMember.get(key) !== connection) return;
    this.byMember.delete(key);
    connection.phase = 'closed';
    try {
      const result = await this.rooms.markDisconnected(roomId, userId, connection.reconnectSeconds ?? 0);
      if (!result.changed) return;
      await this.broadcastRoomState(roomId);
      this.scheduleExpiry(roomId, userId, connection.reconnectSeconds ?? 0);
    } catch (error) {
      console.error('Realtime disconnect:', failure(error).code);
    }
  }

  private ping() {
    for (const connection of this.connections) {
      if (!connection.alive) {
        connection.ws.terminate();
        continue;
      }
      connection.alive = false;
      try {
        connection.ws.ping();
      } catch {
        connection.ws.terminate();
      }
    }
  }
}
