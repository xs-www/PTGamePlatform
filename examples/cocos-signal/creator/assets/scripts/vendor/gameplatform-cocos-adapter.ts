// @static-doc
// 作用：Cocos Web Storage 备份 adapter：导出/恢复清单声明的 localStorage 键并校验封套。
//
// ## 契约与约束
// - 只快照/写入 options.keys[sourceId] 的键；封套来源、版本或键结构不匹配即拒绝。
// - 同步写入失败时按内存快照回滚；成功后调用 onRestored 让游戏重载内存状态。
// @end-static-doc

import type { BackupAdapter, GamePlatform } from './gameplatform-sdk';

export type CocosStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type CocosLocalStorageBackupOptions = {
  /** In Cocos Creator pass `sys.localStorage`. */
  storage: CocosStorage;
  /** Stable backup source ID -> localStorage keys owned by that source. */
  keys: Record<string, readonly string[]>;
  /** Called after a successful restore so the running game can reload its in-memory state. */
  onRestored?: (sourceId: string) => void | Promise<void>;
};

export class CocosBackupError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'CocosBackupError';
  }
}

const FORMAT = 'gameplatform.cocos-localstorage';

type Envelope = {
  format: typeof FORMAT;
  version: 1;
  sourceId: string;
  savedAt: string;
  entries: Record<string, string | null>;
};

function keysFor(options: CocosLocalStorageBackupOptions, sourceId: string): readonly string[] {
  const keys = options.keys[sourceId];
  if (!keys?.length) throw new CocosBackupError(`未声明备份源 ${sourceId} 的存储键`, 'COCOS_SOURCE_UNKNOWN');
  if (keys.some(key => !key)) throw new CocosBackupError('存储键不能为空', 'COCOS_SOURCE_INVALID');
  return keys;
}

/**
 * Builds a Cocos-friendly opaque backup adapter over Web Storage. The adapter
 * snapshots only configured keys and validates the envelope before writing.
 * Game code may wrap the returned adapter to add its own compatibility UI.
 */
export function createCocosLocalStorageBackupAdapter(options: CocosLocalStorageBackupOptions): BackupAdapter {
  return {
    async export(sourceId) {
      const keys = keysFor(options, sourceId);
      const entries: Record<string, string | null> = {};
      for (const key of keys) entries[key] = options.storage.getItem(key);
      const envelope: Envelope = { format: FORMAT, version: 1, sourceId, savedAt: new Date().toISOString(), entries };
      return new Blob([JSON.stringify(envelope)], { type: 'application/json' });
    },

    async restore(sourceId, payload) {
      const keys = keysFor(options, sourceId);
      let parsed: unknown;
      try {
        parsed = JSON.parse(await payload.text());
      } catch {
        throw new CocosBackupError('备份不是有效的 Cocos 存档或不兼容', 'COCOS_INCOMPATIBLE_BACKUP');
      }
      if (!parsed || typeof parsed !== 'object') throw new CocosBackupError('备份格式不兼容', 'COCOS_INCOMPATIBLE_BACKUP');
      const envelope = parsed as Partial<Envelope>;
      if (envelope.format !== FORMAT || envelope.version !== 1 || envelope.sourceId !== sourceId) {
        throw new CocosBackupError('备份格式或来源不兼容', 'COCOS_INCOMPATIBLE_BACKUP');
      }
      if (!envelope.entries || typeof envelope.entries !== 'object') {
        throw new CocosBackupError('备份缺少存储条目', 'COCOS_INCOMPATIBLE_BACKUP');
      }
      const incoming: Record<string, string | null> = {};
      for (const key of keys) {
        const value = envelope.entries[key];
        if (value !== null && typeof value !== 'string') {
          throw new CocosBackupError(`备份缺少有效键 ${key}`, 'COCOS_INCOMPATIBLE_BACKUP');
        }
        incoming[key] = value;
      }
      // Web Storage is synchronous. Keep the previous values in memory so a
      // quota/write failure restores the snapshot instead of leaving half a save.
      const previous = new Map(keys.map(key => [key, options.storage.getItem(key)]));
      try {
        for (const key of keys) {
          const value = incoming[key]!;
          if (value === null) options.storage.removeItem(key);
          else options.storage.setItem(key, value);
        }
      } catch (error) {
        for (const [key, value] of previous) {
          try {
            if (value === null) options.storage.removeItem(key);
            else options.storage.setItem(key, value);
          } catch {
            // Preserve the original write error; the caller must treat the
            // restore as failed if rollback itself cannot complete.
          }
        }
        throw error;
      }
      await options.onRestored?.(sourceId);
    },
  };
}

/**
 * Registers the Web Storage adapter on the shared SDK. Cocos Creator code passes
 * `sys.localStorage`; no engine import is required in this package.
 */
export function registerCocosLocalStorageBackup(
  platform: Pick<GamePlatform, 'backup'>,
  options: CocosLocalStorageBackupOptions,
): BackupAdapter {
  const adapter = createCocosLocalStorageBackupAdapter(options);
  platform.backup.registerAdapter(adapter);
  return adapter;
}
