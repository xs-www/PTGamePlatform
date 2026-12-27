// @static-doc
// 作用：M4 平台房间控制面：创建/加入/离开、邀请码限流、成员继任、断线期与一次性 WS 票据。
//
// ## 契约与约束
// - 房间只绑定 relay 发行的当前活跃版本；加入、连接与重连都重新校验 release.active。
// - 邀请码和 WS 票据只存 SHA-256 摘要；明文邀请码仅保留在本进程内存，服务重启会关闭旧房间。
// - 成员在有 reconnectSeconds 的重连窗口内保留座位与房主身份；到期后离开并按加入顺序继任或关闭。
// - 这是单 Core 的轻量转发控制面：不持久化玩法消息，不承诺强一致帧同步或权威玩法状态。
// @end-static-doc

import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { DbService } from './db.service';
import { apiError } from './api-error';
import type { AuthenticatedSdk } from './activity.service';
import { roomSettings, type ReleaseManifest } from './manifest';
import { runtimeOrigin } from './runtime-origin';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seconds = (name: string, fallback: number, minimum: number) => {
  const parsed = Number(process.env[name]);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  return Math.max(minimum, value);
};

export const wsTicketTtlMs = () => Math.round(seconds('WS_TICKET_TTL_SECONDS', 30, 5) * 1000);
export const roomInviteTtlMs = () => Math.round(seconds('ROOM_INVITE_TTL_SECONDS', 86400, 60) * 1000);
export const joinAttemptsPerMinute = () => Math.floor(seconds('ROOM_JOIN_ATTEMPTS_PER_MINUTE', 10, 1));

export function normalizeInviteCode(value: string) {
  return value.toUpperCase().replace(/[\s-]/g, '');
}

export function formatInviteCode(value: string) {
  const normalized = normalizeInviteCode(value);
  return normalized.match(/.{1,4}/g)?.join('-') ?? normalized;
}

export function generateInviteCode() {
  const bytes = randomBytes(12);
  let code = '';
  for (let i = 0; i < 12; i++) code += ALPHABET[bytes[i]! & 31];
  return code;
}

const ROOM_INCLUDE = {
  members: {
    where: { leftAt: null },
    orderBy: { joinedAt: 'asc' },
    include: { user: { select: { displayName: true } } },
  },
  release: { select: { version: true } },
} satisfies Prisma.RoomInclude;
type RoomWithMembers = Prisma.RoomGetPayload<{ include: typeof ROOM_INCLUDE }>;

export type RoomMemberInfo = {
  userId: string;
  displayName: string;
  role: 'host' | 'member';
  online: boolean;
  lastSeenAt: string;
};

export type RoomInfo = {
  roomId: string;
  gameId: string;
  joinCode?: string;
  inviteExpiresAt?: string;
  host: string;
  members: RoomMemberInfo[];
  release: string;
  stage: string | null;
  state: 'open' | 'closed';
  closedReason: string | null;
  maxPlayers: number;
  reconnectSeconds: number;
  maxMessageBytes: number;
  messagesPerSecond: number;
  createdAt: string;
};

export type WsPrincipal = {
  ticketId: string;
  roomId: string;
  userId: string;
  displayName: string;
  gameId: string;
  releaseId: string;
  releaseVersion: string;
  sdkSessionId: string;
  playSessionId: string;
  manifest: ReleaseManifest;
  maxPlayers: number;
  reconnectSeconds: number;
  maxMessageBytes: number;
  messagesPerSecond: number;
};

type RoomMutation =
  | { roomId: string; left: true; closed: boolean }
  | { roomId: string; left: false; closed: boolean };

@Injectable()
export class RoomsService {
  private readonly inviteCodes = new Map<string, { code: string; expiresAt: Date }>();
  private readonly joinAttempts = new Map<string, number[]>();
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private assertRelay(auth: AuthenticatedSdk) {
    if (
      auth.manifest.mode !== 'relay' ||
      !auth.context.capabilities.includes('rooms') ||
      !auth.context.capabilities.includes('realtime')
    ) {
      throw apiError(403, 'FORBIDDEN', '当前游戏未启用平台房间与实时转发');
    }
    if (roomSettings(auth.manifest).provider !== 'platform') {
      throw apiError(403, 'FORBIDDEN', '该联网游戏未使用平台房间服务');
    }
  }

  private assertActive(auth: AuthenticatedSdk) {
    if (!auth.playSession.release.active) {
      throw apiError(409, 'RELEASE_CHANGED', '游戏版本已更新，请重新开始游戏');
    }
  }

  private throttleJoin(userId: string) {
    const now = Date.now();
    let attempts = this.joinAttempts.get(userId) ?? [];
    attempts = attempts.filter(timestamp => timestamp > now - 60000);
    if (attempts.length >= joinAttemptsPerMinute()) {
      throw apiError(429, 'RATE_LIMITED', '加入房间尝试过于频繁，请稍后重试');
    }
    attempts.push(now);
    this.joinAttempts.set(userId, attempts);
    if (this.joinAttempts.size > 5000) {
      for (const [key, values] of this.joinAttempts) {
        if (!values.some(timestamp => timestamp > now - 60000)) this.joinAttempts.delete(key);
      }
    }
  }

  private info(room: RoomWithMembers, online: ReadonlySet<string>): RoomInfo {
    const invite = this.inviteCodes.get(room.id);
    return {
      roomId: room.id,
      gameId: room.gameId,
      ...(invite ? { joinCode: invite.code, inviteExpiresAt: invite.expiresAt.toISOString() } : {}),
      host: room.ownerId,
      members: room.members.map(member => ({
        userId: member.userId,
        displayName: member.user.displayName,
        role: member.role === 'host' ? 'host' : 'member',
        online: online.has(member.userId),
        lastSeenAt: member.lastSeenAt.toISOString(),
      })),
      release: room.release?.version ?? '',
      stage: room.stage,
      state: room.state === 'open' ? 'open' : 'closed',
      closedReason: room.closedReason,
      maxPlayers: room.maxPlayers,
      reconnectSeconds: room.reconnectSeconds,
      maxMessageBytes: room.maxMessageBytes,
      messagesPerSecond: room.messagesPerSecond,
      createdAt: room.createdAt.toISOString(),
    };
  }

  async roomInfo(roomId: string, online: ReadonlySet<string> = new Set()) {
    if (!uuidPattern.test(roomId)) throw apiError(404, 'ROOM_NOT_FOUND', '房间不存在');
    const room = await this.db.room.findUnique({
      where: { id: roomId },
      include: ROOM_INCLUDE,
    });
    if (!room) throw apiError(404, 'ROOM_NOT_FOUND', '房间不存在');
    return this.info(room, online);
  }

  async createRoom(auth: AuthenticatedSdk, input: { stage?: unknown } = {}) {
    this.assertRelay(auth);
    this.assertActive(auth);
    let stage: string | null = null;
    if (input.stage !== undefined && input.stage !== null) {
      if (typeof input.stage !== 'string' || !input.stage.trim() || input.stage.trim().length > 120) {
        throw apiError(400, 'INVALID_REQUEST', '房间阶段需为 1–120 字符');
      }
      stage = input.stage.trim();
    }
    const existing = await this.db.roomMember.findFirst({
      where: { userId: auth.context.player.id, leftAt: null, room: { gameId: auth.context.gameId, state: 'open' } },
      select: { roomId: true },
    });
    if (existing) throw apiError(409, 'ROOM_ALREADY_JOINED', '你已在另一个开放房间中，请先离开');

    const settings = roomSettings(auth.manifest);
    const code = generateInviteCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + roomInviteTtlMs());
    const room = await this.db.$transaction(async tx => {
      const created = await tx.room.create({
        data: {
          gameId: auth.context.gameId,
          releaseId: auth.playSession.releaseId,
          ownerId: auth.context.player.id,
          maxPlayers: settings.maxPlayers,
          reconnectSeconds: settings.reconnectSeconds,
          maxMessageBytes: settings.maxMessageBytes,
          messagesPerSecond: settings.messagesPerSecond,
          stage,
        },
      });
      await tx.roomInvite.create({
        data: { roomId: created.id, codeHash: sha256(code), expiresAt },
      });
      await tx.roomMember.create({
        data: { roomId: created.id, userId: auth.context.player.id, role: 'host', lastSeenAt: now },
      });
      return created;
    });
    this.inviteCodes.set(room.id, { code: formatInviteCode(code), expiresAt });
    return this.roomInfo(room.id);
  }

  async joinRoom(auth: AuthenticatedSdk, value: unknown, online: ReadonlySet<string> = new Set()) {
    this.assertRelay(auth);
    this.assertActive(auth);
    this.throttleJoin(auth.context.player.id);
    if (typeof value !== 'string' || value.length > 64) {
      throw apiError(404, 'ROOM_INVITE_INVALID', '邀请码无效或已过期');
    }
    const normalized = normalizeInviteCode(value);
    if (!/^[A-HJ-NP-Z2-9]{12}$/.test(normalized)) {
      throw apiError(404, 'ROOM_INVITE_INVALID', '邀请码无效或已过期');
    }
    const now = new Date();
    const joined = await this.db.$transaction(async tx => {
      const invite = await tx.roomInvite.findUnique({
        where: { codeHash: sha256(normalized) },
        include: { room: true },
      });
      if (!invite) throw apiError(404, 'ROOM_INVITE_INVALID', '邀请码无效或已过期');
      // Serialize joins on this room so maxPlayers cannot be exceeded by two concurrent requests.
      await tx.$queryRaw`SELECT "id" FROM "rooms" WHERE "id" = ${invite.roomId}::uuid FOR UPDATE`;
      const room = await tx.room.findUnique({ where: { id: invite.roomId } });
      if (!room || room.state !== 'open' || invite.expiresAt <= now) {
        throw apiError(404, 'ROOM_INVITE_INVALID', '邀请码无效或已过期');
      }
      if (room.gameId !== auth.context.gameId) {
        throw apiError(404, 'ROOM_INVITE_INVALID', '邀请码无效或已过期');
      }
      if (room.releaseId !== auth.playSession.releaseId) {
        throw apiError(409, 'RELEASE_CHANGED', '该房间属于其他游戏版本');
      }
      const existing = await tx.roomMember.findUnique({
        where: { roomId_userId: { roomId: room.id, userId: auth.context.player.id } },
      });
      if (existing && !existing.leftAt) {
        return { roomId: room.id, expiresAt: invite.expiresAt };
      }
      const otherRoom = await tx.roomMember.findFirst({
        where: {
          userId: auth.context.player.id,
          leftAt: null,
          roomId: { not: room.id },
          room: { gameId: room.gameId, state: 'open' },
        },
        select: { roomId: true },
      });
      if (otherRoom) throw apiError(409, 'ROOM_ALREADY_JOINED', '你已在另一个开放房间中，请先离开');
      const active = await tx.roomMember.count({ where: { roomId: room.id, leftAt: null } });
      if (active >= room.maxPlayers) throw apiError(409, 'ROOM_FULL', '房间人数已满');
      if (existing) {
        await tx.roomMember.update({
          where: { roomId_userId: { roomId: room.id, userId: auth.context.player.id } },
          data: { role: 'member', joinedAt: now, leftAt: null, lastSeenAt: now, reconnectUntil: null },
        });
      } else {
        await tx.roomMember.create({
          data: { roomId: room.id, userId: auth.context.player.id, role: 'member', lastSeenAt: now },
        });
      }
      return { roomId: room.id, expiresAt: invite.expiresAt };
    });
    this.inviteCodes.set(joined.roomId, { code: formatInviteCode(normalized), expiresAt: joined.expiresAt });
    return this.roomInfo(joined.roomId, online);
  }

  async roomForMember(auth: AuthenticatedSdk, roomId: string, online: ReadonlySet<string> = new Set()) {
    this.assertRelay(auth);
    if (!uuidPattern.test(roomId)) throw apiError(404, 'ROOM_NOT_FOUND', '房间不存在');
    const member = await this.db.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: auth.context.player.id } },
      include: { room: { include: { release: true } } },
    });
    if (!member || member.leftAt || member.room.gameId !== auth.context.gameId) {
      throw apiError(404, 'ROOM_NOT_FOUND', '房间不存在');
    }
    return this.roomInfo(roomId, online);
  }

  async leaveRoom(auth: AuthenticatedSdk, roomId: string): Promise<RoomMutation> {
    if (!uuidPattern.test(roomId)) return { roomId, left: false, closed: false };
    const mutation = await this.db.$transaction(async tx => {
      const room = await tx.room.findUnique({ where: { id: roomId } });
      if (!room) return { roomId, left: false as const, closed: false };
      if (room.gameId !== auth.context.gameId) return { roomId, left: false as const, closed: false };
      const member = await tx.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId: auth.context.player.id } },
      });
      if (!member || member.leftAt) {
        return { roomId, left: false as const, closed: room.state === 'closed' };
      }
      const now = new Date();
      await tx.roomMember.update({
        where: { roomId_userId: { roomId, userId: auth.context.player.id } },
        data: { leftAt: now, reconnectUntil: null, role: 'member' },
      });
      let closed = room.state === 'closed';
      if (!closed && (room.ownerId === auth.context.player.id || member.role === 'host')) {
        const next = await tx.roomMember.findFirst({
          where: { roomId, leftAt: null, userId: { not: auth.context.player.id } },
          orderBy: { joinedAt: 'asc' },
        });
        if (next) {
          await tx.room.update({ where: { id: roomId }, data: { ownerId: next.userId } });
          await tx.roomMember.update({
            where: { roomId_userId: { roomId, userId: next.userId } },
            data: { role: 'host' },
          });
        } else {
          await tx.room.update({
            where: { id: roomId },
            data: { state: 'closed', closedAt: now, closedReason: 'EMPTY' },
          });
          closed = true;
        }
      } else if (!closed) {
        const remaining = await tx.roomMember.count({ where: { roomId, leftAt: null } });
        if (remaining === 0) {
          await tx.room.update({
            where: { id: roomId },
            data: { state: 'closed', closedAt: now, closedReason: 'EMPTY' },
          });
          closed = true;
        }
      }
      return { roomId, left: true as const, closed };
    });
    if (mutation.closed) this.inviteCodes.delete(roomId);
    return mutation;
  }

  async createWsTicket(auth: AuthenticatedSdk, roomId: string) {
    this.assertRelay(auth);
    this.assertActive(auth);
    if (!uuidPattern.test(roomId)) throw apiError(404, 'ROOM_NOT_FOUND', '房间不存在');
    const room = await this.db.room.findUnique({ where: { id: roomId }, include: { members: true } });
    if (!room || room.state !== 'open' || room.gameId !== auth.context.gameId || room.releaseId !== auth.playSession.releaseId) {
      throw apiError(409, 'ROOM_CLOSED', '房间已关闭或不属于当前游戏版本');
    }
    if (!room.members.some(member => member.userId === auth.context.player.id && !member.leftAt)) {
      throw apiError(403, 'FORBIDDEN', '你不是该房间成员');
    }
    const now = new Date();
    const ticket = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + wsTicketTtlMs());
    await this.db.$transaction([
      this.db.realtimeTicket.deleteMany({ where: { sdkSessionId: auth.sdkSessionId, expiresAt: { lt: now } } }),
      this.db.realtimeTicket.create({
        data: { ticketHash: sha256(ticket), roomId, sdkSessionId: auth.sdkSessionId, expiresAt },
      }),
    ]);
    return { ticket, expiresAt: expiresAt.toISOString() };
  }

  async canRelay(roomId: string, userId: string, releaseId: string) {
    const room = await this.db.room.findUnique({
      where: { id: roomId },
      select: { state: true, releaseId: true, release: { select: { active: true } } },
    });
    if (!room || room.state !== 'open' || room.releaseId !== releaseId || !room.release.active) return false;
    const member = await this.db.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { leftAt: true },
    });
    return Boolean(member && !member.leftAt);
  }

  async consumeWsTicket(value: unknown, origin: string): Promise<WsPrincipal> {
    if (typeof value !== 'string' || value.length < 20 || value.length > 256) {
      throw apiError(401, 'INVALID_WS_TICKET', '实时连接票据无效或已过期');
    }
    const now = new Date();
    return this.db.$transaction(async tx => {
      const ticket = await tx.realtimeTicket.findUnique({
        where: { ticketHash: sha256(value) },
        include: {
          room: { include: { release: true } },
          sdkSession: { include: { playSession: { include: { user: true, release: true } } } },
        },
      });
      if (!ticket || ticket.consumedAt || ticket.expiresAt <= now) {
        throw apiError(401, 'INVALID_WS_TICKET', '实时连接票据无效或已过期');
      }
      const sdk = ticket.sdkSession;
      const play = sdk.playSession;
      const manifest = play.release.manifest as unknown as ReleaseManifest;
      if (sdk.revokedAt || sdk.expiresAt <= now || play.endedAt || play.state === 'ended') {
        throw apiError(401, 'UNAUTHENTICATED', '游戏会话已过期，请重新开始游戏');
      }
      if (
        ticket.room.state !== 'open' ||
        ticket.room.gameId !== play.gameId ||
        ticket.room.releaseId !== play.releaseId ||
        manifest.mode !== 'relay'
      ) {
        throw apiError(
          409,
          ticket.room.closedReason === 'RELEASE_CHANGED' ? 'RELEASE_CHANGED' : 'ROOM_CLOSED',
          ticket.room.closedReason === 'RELEASE_CHANGED' ? '游戏版本已更新，请重新开始游戏' : '房间已关闭',
        );
      }
      if (!ticket.room.release.active) {
        throw apiError(409, 'RELEASE_CHANGED', '游戏版本已更新，请重新开始游戏');
      }
      if (!origin || origin !== runtimeOrigin(ticket.room.gameId)) {
        throw apiError(403, 'FORBIDDEN', 'WebSocket 来源不受信任');
      }
      const member = await tx.roomMember.findUnique({
        where: { roomId_userId: { roomId: ticket.roomId, userId: play.userId } },
      });
      if (!member || member.leftAt) throw apiError(403, 'NOT_ROOM_MEMBER', '你不是该房间成员');
      const claimed = await tx.realtimeTicket.updateMany({
        where: { id: ticket.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) throw apiError(401, 'INVALID_WS_TICKET', '实时连接票据无效或已过期');
      await tx.roomMember.update({
        where: { roomId_userId: { roomId: ticket.roomId, userId: play.userId } },
        data: { lastSeenAt: now, reconnectUntil: null },
      });
      return {
        ticketId: ticket.id,
        roomId: ticket.roomId,
        userId: play.userId,
        displayName: play.user.displayName,
        gameId: play.gameId,
        releaseId: play.releaseId,
        releaseVersion: play.release.version,
        sdkSessionId: sdk.id,
        playSessionId: play.id,
        manifest,
        maxPlayers: ticket.room.maxPlayers,
        reconnectSeconds: ticket.room.reconnectSeconds,
        maxMessageBytes: ticket.room.maxMessageBytes,
        messagesPerSecond: ticket.room.messagesPerSecond,
      };
    });
  }

  async markDisconnected(roomId: string, userId: string, reconnectSeconds: number) {
    const now = new Date();
    const reconnectUntil = new Date(now.getTime() + Math.max(0, reconnectSeconds) * 1000);
    const result = await this.db.roomMember.updateMany({
      where: { roomId, userId, leftAt: null },
      data: { lastSeenAt: now, reconnectUntil },
    });
    return { changed: result.count === 1, reconnectUntil };
  }

  async expireDisconnected(roomId: string, userId: string) {
    return this.db.$transaction(async tx => {
      const now = new Date();
      const room = await tx.room.findUnique({ where: { id: roomId } });
      if (!room) return { changed: false, closed: false };
      if (room.state !== 'open') return { changed: false, closed: true };
      const member = await tx.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId } },
      });
      if (!member || member.leftAt || !member.reconnectUntil || member.reconnectUntil > now) {
        return { changed: false, closed: false };
      }
      const changed = await tx.roomMember.updateMany({
        where: {
          roomId,
          userId,
          leftAt: null,
          reconnectUntil: { lte: now },
        },
        data: { leftAt: now, reconnectUntil: null, role: 'member' },
      });
      if (changed.count !== 1) return { changed: false, closed: false };
      let closed = false;
      if (room.ownerId === userId || member.role === 'host') {
        const next = await tx.roomMember.findFirst({
          where: { roomId, leftAt: null, userId: { not: userId } },
          orderBy: { joinedAt: 'asc' },
        });
        if (next) {
          await tx.room.update({ where: { id: roomId }, data: { ownerId: next.userId } });
          await tx.roomMember.update({
            where: { roomId_userId: { roomId, userId: next.userId } },
            data: { role: 'host' },
          });
        } else {
          await tx.room.update({
            where: { id: roomId },
            data: { state: 'closed', closedAt: now, closedReason: 'EMPTY' },
          });
          closed = true;
        }
      }
      if (closed) this.inviteCodes.delete(roomId);
      return { changed: true, closed };
    });
  }

  forgetRoom(roomId: string) {
    this.inviteCodes.delete(roomId);
  }

  async closeOpenRoomsOnStartup(reason = 'SERVER_RESTART') {
    const rooms = await this.db.room.findMany({ where: { state: 'open' }, select: { id: true } });
    if (!rooms.length) return 0;
    const ids = rooms.map(room => room.id);
    const now = new Date();
    await this.db.$transaction([
      this.db.roomMember.updateMany({
        where: { roomId: { in: ids }, leftAt: null },
        data: { leftAt: now, reconnectUntil: null, role: 'member' },
      }),
      this.db.room.updateMany({
        where: { id: { in: ids }, state: 'open' },
        data: { state: 'closed', closedAt: now, closedReason: reason },
      }),
    ]);
    for (const id of ids) this.inviteCodes.delete(id);
    return ids.length;
  }
}
