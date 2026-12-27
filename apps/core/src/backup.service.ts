// @static-doc
// 作用：玩家不透明备份服务：声明源校验、短期上传令牌、内容校验落盘与所有权范围查询。
//
// ## 契约与约束
// - 备份只绑定当前 SDK 会话的玩家/游戏/发行版本，不接受客户端提交的 owner。
// - POST /backups 返回短期 uploadToken；上传成功后立即清空哈希并使令牌失效。
// - 原始 bytes 记为不可变 SHA-256 Blob；重用 M2 StorageBundle（kind=backup）参与归档/恢复。
// @end-static-doc

import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { ActivityService, type AuthenticatedSdk } from './activity.service';
import { apiError } from './api-error';
import { DbService } from './db.service';
import { StorageService } from './storage.service';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const backupUploadTtlMs = () => {
  const configured = Number(process.env.BACKUP_UPLOAD_TTL_SECONDS);
  return Math.max(30, Number.isFinite(configured) && configured > 0 ? configured : 300) * 1000;
};
const backupMaxBytes = () => {
  const configured = Number(process.env.BACKUP_MAX_BYTES);
  return Math.max(1, Number.isFinite(configured) && configured > 0 ? configured : 100 * 1024 * 1024);
};

type BackupWithRelease = Prisma.BackupGetPayload<{ include: { release: true } }>;

@Injectable()
export class BackupService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ActivityService) private readonly activity: ActivityService,
  ) {}

  private bearer(req: IncomingMessage) {
    const header = req.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer\s+(.+)$/i.exec(header) : null;
    if (!match?.[1]?.trim()) throw apiError(401, 'UNAUTHENTICATED', '缺少上传凭据');
    return match[1].trim();
  }

  async create(auth: AuthenticatedSdk, body: { sourceId?: unknown; notes?: unknown }) {
    this.activity.requireCapability(auth, 'backup');
    const sourceId = body?.sourceId;
    if (typeof sourceId !== 'string' || !auth.manifest.backup?.sources.some(source => source.id === sourceId)) {
      throw apiError(400, 'INVALID_BACKUP_SOURCE', '当前版本未声明该备份源');
    }
    if (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 500)) {
      throw apiError(400, 'INVALID_REQUEST', '备份备注不能超过 500 字符');
    }
    const uploadToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + backupUploadTtlMs());
    const backup = await this.db.$transaction(async tx => {
      const created = await tx.backup.create({
        data: {
          gameId: auth.context.gameId,
          releaseId: auth.playSession.releaseId,
          ownerKind: 'player',
          ownerUserId: auth.context.player.id,
          sourceId,
          state: 'pending',
          notes: typeof body.notes === 'string' ? body.notes : null,
          uploadTokenHash: sha256(uploadToken),
          uploadExpiresAt: expiresAt,
        },
      });
      await tx.backupOperation.create({
        data: { backupId: created.id, type: 'create', requesterId: auth.context.player.id, result: 'pending' },
      });
      return created;
    });
    return { backupId: backup.id, uploadToken, expiresAt: expiresAt.toISOString(), maxBytes: backupMaxBytes() };
  }

  private async pendingUpload(backupId: string, token: string): Promise<BackupWithRelease> {
    const backup = await this.db.backup.findUnique({ where: { id: backupId }, include: { release: true } });
    if (!backup) throw apiError(404, 'NOT_FOUND', '备份不存在');
    if (backup.state === 'ready' || backup.state === 'archived') throw apiError(409, 'BACKUP_ALREADY_UPLOADED', '备份内容已提交');
    if (!backup.uploadTokenHash || !backup.uploadExpiresAt || backup.uploadExpiresAt <= new Date()) {
      throw apiError(401, 'UPLOAD_EXPIRED', '上传凭据已过期');
    }
    const actual = Buffer.from(sha256(token), 'hex');
    const expected = Buffer.from(backup.uploadTokenHash, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw apiError(401, 'UNAUTHENTICATED', '上传凭据无效');
    }
    if (backup.ownerKind !== 'player' || !backup.ownerUserId) throw apiError(403, 'FORBIDDEN', '备份所有权无效');
    return backup;
  }

  async upload(backupId: string, req: IncomingMessage) {
    const token = this.bearer(req);
    await this.pendingUpload(backupId, token);
    const limit = backupMaxBytes();
    const declared = Number(req.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > limit) throw apiError(413, 'QUOTA_EXCEEDED', '备份超过单次大小上限');
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > limit) throw apiError(413, 'QUOTA_EXCEEDED', '备份超过单次大小上限');
      chunks.push(buffer);
    }
    const data = Buffer.concat(chunks, total);
    return this.storage.exclusive(async () => {
      // Recheck after receiving the stream: an upload token is single-use once the commit succeeds.
      const backup = await this.pendingUpload(backupId, token);
      const prepared = await this.storage.prepare([{ path: 'content', data }]);
      const readyAt = new Date();
      const manifest: Prisma.InputJsonValue = {
        id: backup.gameId,
        version: backup.release.version,
        backupId: backup.id,
        sourceId: backup.sourceId,
        sha256: prepared[0]!.hash,
        bytes: data.length,
      };
      await this.db.$transaction(async tx => {
        await this.storage.record(tx, backup.id, 'backup', manifest, prepared);
        await tx.backup.update({
          where: { id: backup.id },
          data: {
            state: 'ready',
            blobHash: prepared[0]!.hash,
            bytes: prepared[0]!.bytes,
            readyAt,
            uploadTokenHash: null,
            uploadExpiresAt: null,
          },
        });
        await tx.backupOperation.create({
          data: { backupId: backup.id, type: 'create', requesterId: backup.ownerUserId!, result: 'ready' },
        });
      });
      return this.present(await this.db.backup.findUniqueOrThrow({ where: { id: backup.id }, include: { release: true } }));
    });
  }

  private async present(backup: BackupWithRelease) {
    const bundle = await this.db.storageBundle.findUnique({ where: { id: backup.id }, select: { archiveState: true, restorePending: true } });
    const available = backup.state === 'ready' ? await this.storage.available(backup.id) : false;
    const availability = available
      ? 'available'
      : bundle?.restorePending
        ? 'restoring'
        : bundle?.archiveState === 'archived'
          ? 'archived'
          : backup.state === 'pending'
            ? 'pending'
            : 'unavailable';
    return {
      id: backup.id,
      sourceId: backup.sourceId,
      release: backup.release.version,
      createdAt: backup.createdAt.toISOString(),
      bytes: Number(backup.bytes),
      checksum: backup.blobHash,
      availability,
      state: backup.state,
      pinned: backup.pinned,
      notes: backup.notes,
    };
  }

  private async listOwned(userId: string, gameId: string, sourceId?: string) {
    const rows = await this.db.backup.findMany({
      where: {
        ownerKind: 'player',
        ownerUserId: userId,
        gameId,
        state: 'ready',
        ...(sourceId ? { sourceId } : {}),
      },
      include: { release: true },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rows.map(row => this.present(row)));
  }

  async listForSdk(auth: AuthenticatedSdk, sourceId?: string) {
    this.activity.requireCapability(auth, 'backup');
    if (sourceId !== undefined && (typeof sourceId !== 'string' || !auth.manifest.backup?.sources.some(source => source.id === sourceId))) {
      throw apiError(400, 'INVALID_BACKUP_SOURCE', '当前版本未声明该备份源');
    }
    return this.listOwned(auth.context.player.id, auth.context.gameId, sourceId);
  }

  listForPortal(userId: string, gameId: string, sourceId?: string) {
    if (sourceId !== undefined && typeof sourceId !== 'string') throw apiError(400, 'INVALID_REQUEST', '无效的备份源');
    return this.listOwned(userId, gameId, sourceId);
  }

  private async content(userId: string, gameId: string, backupId: string) {
    return this.storage.exclusive(async () => {
      const backup = await this.db.backup.findUnique({ where: { id: backupId }, include: { release: true } });
      if (!backup || backup.gameId !== gameId || backup.ownerKind !== 'player' || backup.ownerUserId !== userId) {
        throw apiError(404, 'NOT_FOUND', '备份不存在');
      }
      if (backup.state !== 'ready' || !backup.blobHash) throw apiError(409, 'BACKUP_UNAVAILABLE', '备份尚未就绪');
      if (!(await this.storage.available(backup.id))) {
        await this.storage.requestRestore(backup.id);
        throw apiError(409, 'BACKUP_UNAVAILABLE', '备份正在从冷存储恢复，请稍后重试');
      }
      const data = await this.storage.read(backup.id, 'content');
      if (!data) throw apiError(409, 'BACKUP_UNAVAILABLE', '备份内容暂不可用');
      await this.db.backupOperation.create({
        data: { backupId: backup.id, type: 'restore', requesterId: userId, result: 'downloaded' },
      });
      return { backup, data };
    });
  }

  downloadForSdk(auth: AuthenticatedSdk, backupId: string) {
    this.activity.requireCapability(auth, 'backup');
    return this.content(auth.context.player.id, auth.context.gameId, backupId);
  }

  downloadForPortal(userId: string, gameId: string, backupId: string) {
    return this.content(userId, gameId, backupId);
  }
}
