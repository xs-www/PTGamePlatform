// @static-doc
// 作用：M3–M5 游戏会话与活动服务：启动票据兑换、SDK 令牌、心跳计时、成就解锁、摘要与 dedicated 上下文。
//
// ## 契约与约束
// - 票据与 SDK 令牌仅存 SHA-256 哈希；票据绑定 PlaySession + purposeOrigin 且单次兑换。
// - 心跳串行执行；只有前后台状态都为前台才计入区间，单次间隔最多补记一个心跳周期。
// - 计时按用户/游戏区间并集写入 UTC 日表，多个会话重叠不重复累计。
// - M4 relay 的 exchange/authenticate 要求发行仍是 active；升版事务可终止旧版本会话并撤销其 SDK 令牌。
// @end-static-doc

import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { DbService } from './db.service';
import { apiError } from './api-error';
import { capabilitiesOf, type AchievementDefinition, type ReleaseManifest } from './manifest';
import { dailySeconds, totalSeconds, type TimeWindow } from './playtime';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const envSeconds = (name: string, fallback: number, minimum: number) => {
  const parsed = Number(process.env[name]);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  return Math.max(minimum, value);
};
export const heartbeatIntervalMs = () => Math.round(envSeconds('PLAY_HEARTBEAT_SECONDS', 30, 1) * 1000);
export const sdkSessionTtlMs = () => Math.round(envSeconds('SDK_SESSION_TTL_SECONDS', 900, 60) * 1000);
export const launchTicketTtlMs = () => Math.round(envSeconds('LAUNCH_TICKET_TTL_SECONDS', 60, 5) * 1000);

type CleanPlayer = { id: string; displayName: string };
type ReleaseRef = { id: string; gameId: string; version: string };
type PlayLookup = {
  id: string;
  userId: string;
  gameId: string;
  releaseId: string;
  startedAt: Date;
  lastHeartbeat: Date;
  endedAt: Date | null;
  foreground: boolean;
  creditedSeconds: number;
  state: string;
};
type SessionWithContext = PlayLookup & {
  release: { version: string; manifest: Prisma.JsonValue; active: boolean };
  user: { displayName: string };
};

export type PlatformContext = {
  player: { id: string; displayName: string };
  gameId: string;
  release: string;
  sessionId: string;
  capabilities: string[];
  assets: { id: string; version: string }[];
  server?: { path: string; protocolVersion: string };
};
export type AuthenticatedSdk = {
  sdkSessionId: string;
  playSession: SessionWithContext;
  manifest: ReleaseManifest;
  context: PlatformContext;
};

@Injectable()
export class ActivityService {
  private tail: Promise<void> = Promise.resolve();
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  private contextFor(session: Pick<SessionWithContext, 'id' | 'userId' | 'gameId' | 'release' | 'user'>): PlatformContext {
    const manifest = session.release.manifest as unknown as ReleaseManifest;
    const server = manifest.mode === 'dedicated' && manifest.server
      ? { path: '/game-api', protocolVersion: manifest.server.protocolVersion }
      : undefined;
    return {
      player: { id: session.userId, displayName: session.user.displayName },
      gameId: session.gameId,
      release: session.release.version,
      sessionId: session.id,
      capabilities: capabilitiesOf(manifest),
      assets: manifest.assets ?? [],
      ...(server ? { server } : {}),
    };
  }

  async startSession(player: CleanPlayer, release: ReleaseRef, origin: string) {
    const now = new Date();
    const ticket = randomBytes(32).toString('base64url');
    const nonce = randomBytes(16).toString('hex');
    const expiresAt = new Date(now.getTime() + launchTicketTtlMs());
    const session = await this.db.$transaction(async tx => {
      const created = await tx.playSession.create({
        data: { userId: player.id, gameId: release.gameId, releaseId: release.id, startedAt: now, lastHeartbeat: now, foreground: true, state: 'active' },
      });
      await tx.launchTicket.create({
        data: { ticketHash: sha256(ticket), playSessionId: created.id, purposeOrigin: origin, expiresAt },
      });
      return created;
    });
    return { id: session.id, nonce, ticket, expiresAt: expiresAt.toISOString(), heartbeatIntervalMs: heartbeatIntervalMs() };
  }

  async exchange(ticket: unknown, sessionId: unknown, origin: string) {
    if (typeof ticket !== 'string' || ticket.length < 20 || ticket.length > 256 || typeof sessionId !== 'string' || !sessionId) {
      throw apiError(400, 'INVALID_REQUEST', '缺少启动票据或会话');
    }
    if (!origin) throw apiError(401, 'INVALID_LAUNCH_TICKET', '缺少启动来源');
    const now = new Date();
    let token = '';
    let expiresAt = new Date();
    let context: PlatformContext | undefined;
    await this.db.$transaction(async tx => {
      const row = await tx.launchTicket.findUnique({
        where: { ticketHash: sha256(ticket) },
        include: { playSession: { include: { user: true, release: true } } },
      });
      if (
        !row ||
        row.playSessionId !== sessionId ||
        row.purposeOrigin !== origin ||
        row.consumedAt ||
        row.expiresAt <= now ||
        row.playSession.endedAt ||
        row.playSession.state === 'ended'
      ) {
        throw apiError(401, 'INVALID_LAUNCH_TICKET', '启动票据无效或已过期');
      }
      const mode = (row.playSession.release.manifest as unknown as ReleaseManifest).mode;
      if (mode !== 'singleplayer' && !row.playSession.release.active) {
        throw apiError(409, 'RELEASE_CHANGED', '游戏版本已更新，请重新开始游戏');
      }
      const claimed = await tx.launchTicket.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: now } });
      if (claimed.count !== 1) throw apiError(409, 'LAUNCH_TICKET_USED', '启动票据已使用');
      token = randomBytes(32).toString('base64url');
      expiresAt = new Date(now.getTime() + sdkSessionTtlMs());
      await tx.sdkSession.create({
        data: { tokenHash: sha256(token), playSessionId: row.playSessionId, expiresAt, lastUsedAt: now },
      });
      await tx.playSession.update({
        where: { id: row.playSessionId },
        data: { lastHeartbeat: now, foreground: true, state: 'active' },
      });
      context = this.contextFor(row.playSession);
    });
    return { token, expiresAt: expiresAt.toISOString(), heartbeatIntervalMs: heartbeatIntervalMs(), context: context! };
  }

  async authenticate(req: IncomingMessage): Promise<AuthenticatedSdk> {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer\s+(.+)$/i.exec(header) : null;
    if (!match?.[1]?.trim()) throw apiError(401, 'UNAUTHENTICATED', '缺少游戏会话令牌');
    const sdk = await this.db.sdkSession.findUnique({
      where: { tokenHash: sha256(match[1].trim()) },
      include: { playSession: { include: { user: true, release: true } } },
    });
    const now = new Date();
    if (
      !sdk ||
      sdk.revokedAt ||
      sdk.expiresAt <= now ||
      sdk.playSession.endedAt ||
      sdk.playSession.state === 'ended'
    ) {
      throw apiError(401, 'UNAUTHENTICATED', '游戏会话已过期，请重新开始游戏');
    }
    const manifest = sdk.playSession.release.manifest as unknown as ReleaseManifest;
    if (manifest.mode !== 'singleplayer' && !sdk.playSession.release.active) {
      throw apiError(409, 'RELEASE_CHANGED', '游戏版本已更新，请重新开始游戏');
    }
    const expiresAt = new Date(now.getTime() + sdkSessionTtlMs());
    await this.db.sdkSession.update({ where: { id: sdk.id }, data: { lastUsedAt: now, expiresAt } });
    return {
      sdkSessionId: sdk.id,
      playSession: sdk.playSession,
      manifest,
      context: this.contextFor(sdk.playSession),
    };
  }

  requireCapability(auth: AuthenticatedSdk, capability: 'backup' | 'achievements' | 'rooms' | 'realtime') {
    if (!auth.context.capabilities.includes(capability)) {
      throw apiError(403, 'FORBIDDEN', '此游戏未启用该能力');
    }
  }

  heartbeatForSdk(req: IncomingMessage, sessionId: string, foreground: boolean) {
    return this.authenticate(req).then(auth => {
      if (auth.playSession.id !== sessionId) throw apiError(403, 'FORBIDDEN', '令牌不属于该游玩会话');
      return this.heartbeat(auth.playSession.userId, sessionId, foreground);
    });
  }

  endForSdk(req: IncomingMessage, sessionId: string) {
    return this.authenticate(req).then(auth => {
      if (auth.playSession.id !== sessionId) throw apiError(403, 'FORBIDDEN', '令牌不属于该游玩会话');
      return this.end(auth.playSession.userId, sessionId);
    });
  }

  heartbeat(userId: string, sessionId: string, foreground: boolean) {
    return this.serial(() =>
      this.db.$transaction(async tx => {
        const session = await tx.playSession.findUnique({ where: { id: sessionId } });
        if (!session || session.userId !== userId) throw apiError(404, 'NOT_FOUND', '游玩会话不存在');
        if (session.state === 'ended' || session.endedAt) throw apiError(409, 'SESSION_ENDED', '游玩会话已结束');
        const now = new Date();
        const intervalMs = heartbeatIntervalMs();
        await this.addWindow(tx, session, foreground, now, intervalMs);
        const updated = await tx.playSession.update({ where: { id: session.id }, data: { lastHeartbeat: now, foreground } });
        const playtimeSeconds = await this.recalculateDaily(tx, session.userId, session.gameId);
        return {
          sessionId: session.id,
          state: 'active',
          foreground,
          creditedSeconds: updated.creditedSeconds,
          playtimeSeconds,
          heartbeatIntervalMs: intervalMs,
          serverTime: now.toISOString(),
        };
      }),
    );
  }

  end(userId: string, sessionId: string) {
    return this.serial(() =>
      this.db.$transaction(async tx => {
        const session = await tx.playSession.findUnique({ where: { id: sessionId } });
        if (!session || session.userId !== userId) throw apiError(404, 'NOT_FOUND', '游玩会话不存在');
        const now = new Date();
        if (session.state !== 'ended' && !session.endedAt) {
          await this.addWindow(tx, session, true, now, heartbeatIntervalMs());
          await tx.sdkSession.updateMany({
            where: { playSessionId: session.id, revokedAt: null },
            data: { revokedAt: now },
          });
          await tx.playSession.update({
            where: { id: session.id },
            data: { lastHeartbeat: now, foreground: false, endedAt: now, state: 'ended' },
          });
        }
        const updated = await tx.playSession.findUniqueOrThrow({ where: { id: session.id } });
        const playtimeSeconds = await this.recalculateDaily(tx, session.userId, session.gameId);
        return {
          sessionId: session.id,
          state: 'ended',
          creditedSeconds: updated.creditedSeconds,
          playtimeSeconds,
          endedAt: (updated.endedAt ?? now).toISOString(),
        };
      }),
    );
  }

  /**
   * Release activation ends old relay play sessions in the publishing transaction.
   * The in-flight heartbeat interval is deliberately not extended while a release is being replaced.
   */
  async terminateReleaseSessions(tx: Prisma.TransactionClient, releaseId: string) {
    const sessions = await tx.playSession.findMany({
      where: { releaseId, state: 'active', endedAt: null },
      select: { id: true },
    });
    if (!sessions.length) return 0;
    const ids = sessions.map(session => session.id);
    const now = new Date();
    await tx.sdkSession.updateMany({
      where: { playSessionId: { in: ids }, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.playSession.updateMany({
      where: { id: { in: ids } },
      data: { state: 'ended', endedAt: now, foreground: false, lastHeartbeat: now },
    });
    return ids.length;
  }

  private async addWindow(
    tx: Prisma.TransactionClient,
    session: PlayLookup,
    nextForeground: boolean,
    now: Date,
    intervalMs: number,
  ) {
    if (session.foreground && nextForeground) {
      const start = Math.max(session.lastHeartbeat.getTime(), session.startedAt.getTime());
      const end = Math.min(now.getTime(), start + intervalMs);
      if (end > start) {
        await tx.playtimeInterval.createMany({
          data: [{ sessionId: session.id, userId: session.userId, gameId: session.gameId, windowStart: new Date(start), windowEnd: new Date(end) }],
          skipDuplicates: true,
        });
      }
    }
    const intervals = await tx.playtimeInterval.findMany({
      where: { sessionId: session.id },
      select: { windowStart: true, windowEnd: true },
    });
    await tx.playSession.update({
      where: { id: session.id },
      data: { creditedSeconds: totalSeconds(intervals.map(window => ({ start: window.windowStart, end: window.windowEnd }))) },
    });
  }

  private async recalculateDaily(tx: Prisma.TransactionClient, userId: string, gameId: string) {
    const rows = await tx.playtimeInterval.findMany({
      where: { userId, gameId },
      select: { windowStart: true, windowEnd: true },
    });
    const windows: TimeWindow[] = rows.map(row => ({ start: row.windowStart, end: row.windowEnd }));
    const daily = dailySeconds(windows);
    for (const [day, seconds] of daily) {
      const date = new Date(`${day}T00:00:00.000Z`);
      await tx.playtimeDaily.upsert({
        where: { userId_gameId_day: { userId, gameId, day: date } },
        create: { userId, gameId, day: date, seconds },
        update: { seconds },
      });
    }
    return [...daily.values()].reduce((sum, seconds) => sum + seconds, 0);
  }

  async summary(userId: string, gameId: string) {
    const [daily, last, definitions, unlocks, active] = await Promise.all([
      this.db.playtimeDaily.aggregate({ where: { userId, gameId }, _sum: { seconds: true } }),
      this.db.playSession.findFirst({ where: { userId, gameId }, orderBy: { lastHeartbeat: 'desc' }, select: { lastHeartbeat: true } }),
      this.db.achievementDefinition.findMany({ where: { gameId }, orderBy: { stableId: 'asc' } }),
      this.db.userAchievement.findMany({ where: { userId, gameId } }),
      this.db.playSession.findFirst({
        where: { userId, gameId, state: 'active', endedAt: null, lastHeartbeat: { gt: new Date(Date.now() - 2 * heartbeatIntervalMs()) } },
        select: { id: true },
      }),
    ]);
    const unlocked = new Map(unlocks.map(unlock => [unlock.achievementId, unlock.unlockedAt]));
    return {
      playtimeSeconds: daily._sum.seconds ?? 0,
      lastPlayedAt: last?.lastHeartbeat.toISOString() ?? null,
      active: Boolean(active),
      achievements: definitions
        .filter(definition => definition.status === 'active' || unlocked.has(definition.stableId))
        .map(definition => ({
          id: definition.stableId,
          title: definition.title,
          status: definition.status,
          unlockedAt: unlocked.get(definition.stableId)?.toISOString() ?? null,
        })),
    };
  }

  async syncAchievements(
    tx: Prisma.TransactionClient,
    gameId: string,
    releaseVersion: string,
    definitions: AchievementDefinition[],
  ) {
    for (const definition of definitions) {
      await tx.achievementDefinition.upsert({
        where: { gameId_stableId: { gameId, stableId: definition.id } },
        create: { gameId, stableId: definition.id, title: definition.title, introducedRelease: releaseVersion, status: 'active' },
        update: { title: definition.title, status: 'active' },
      });
    }
    const activeIds = definitions.map(definition => definition.id);
    await tx.achievementDefinition.updateMany({
      where: { gameId, status: 'active', stableId: { notIn: activeIds } },
      data: { status: 'retired' },
    });
  }

  async unlock(auth: AuthenticatedSdk, achievementId: string) {
    this.requireCapability(auth, 'achievements');
    if (!(auth.manifest.achievements ?? []).some(achievement => achievement.id === achievementId)) {
      throw apiError(404, 'ACHIEVEMENT_UNKNOWN', '当前版本未定义该成就');
    }
    const definition = await this.db.achievementDefinition.findUnique({
      where: { gameId_stableId: { gameId: auth.context.gameId, stableId: achievementId } },
    });
    if (!definition || definition.status !== 'active') throw apiError(404, 'ACHIEVEMENT_UNKNOWN', '当前版本未定义该成就');
    const created = await this.db.userAchievement.createMany({
      data: [{ userId: auth.context.player.id, gameId: auth.context.gameId, achievementId, releaseId: auth.playSession.releaseId }],
      skipDuplicates: true,
    });
    const unlocked = await this.db.userAchievement.findUniqueOrThrow({
      where: { userId_gameId_achievementId: { userId: auth.context.player.id, gameId: auth.context.gameId, achievementId } },
    });
    return { id: achievementId, unlockedAt: unlocked.unlockedAt.toISOString(), alreadyUnlocked: created.count === 0 };
  }
}
