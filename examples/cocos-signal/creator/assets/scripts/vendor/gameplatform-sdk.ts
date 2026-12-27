// @static-doc
// 作用：浏览器/ESM 游戏 SDK：跨源握手、内存会话令牌、备份 adapter、成就与素材 URL 解析。
//
// ## 契约与约束
// - ready 只处理来自 window.parent、预期门户 origin 且 nonce 匹配的 gp.v1 消息。
// - 启动票据由 gp.host.launch 送达并只用于换取内存 token；token 不进 URL 或持久存储。
// - backup.create 先调用 adapter.export 得到 Blob，再以短期 uploadToken 上传原始字节。
// @end-static-doc

export const PROTOCOL = 'gp.v1';
export const SDK_VERSION = '1.0.0';

export type PlayerIdentity = { id: string; displayName: string };
export type PlatformAsset = { id: string; version: string };
export type PlatformContext = {
  player: PlayerIdentity;
  gameId: string;
  release: string;
  sessionId: string;
  capabilities: string[];
  assets: PlatformAsset[];
};

export interface BackupAdapter {
  export(sourceId: string): Promise<Blob>;
  restore(sourceId: string, payload: Blob): Promise<void>;
}

export type BackupInfo = {
  id: string;
  sourceId: string;
  release: string;
  createdAt: string;
  bytes: number;
  checksum: string;
  availability: 'available' | 'archived' | 'restoring' | 'unavailable' | string;
  state?: string;
  pinned?: boolean;
  notes?: string | null;
};

export type AchievementState = {
  id: string;
  title?: string;
  unlockedAt: string | null;
  status?: string;
};

export interface GamePlatform {
  ready(): Promise<PlatformContext>;
  getContext(): PlatformContext;
  backup: {
    registerAdapter(adapter: BackupAdapter): void;
    create(sourceId: string): Promise<{ backupId: string }>;
    list(sourceId?: string): Promise<BackupInfo[]>;
    restore(sourceId: string, backupId: string): Promise<void>;
  };
  achievements: {
    unlock(id: string): Promise<void>;
    list(): Promise<AchievementState[]>;
  };
  assets: {
    resolve(packageId: string, relativePath: string): string;
  };
  /** Stops SDK timers and removes the message listener. The shell owns session end. */
  close(): void;
}

export type GamePlatformOptions = {
  window?: Window;
  location?: Pick<Location, 'href' | 'origin' | 'search'>;
  fetch?: typeof fetch;
  hostOrigin?: string;
  nonce?: string;
  randomUUID?: () => string;
  readyTimeoutMs?: number;
};

export class GamePlatformError extends Error {
  constructor(message: string, readonly code = 'SDK_ERROR', readonly status?: number) {
    super(message);
    this.name = 'GamePlatformError';
  }
}

type Envelope<T = unknown> = {
  protocol: typeof PROTOCOL;
  requestId: string;
  type: string;
  nonce: string;
  payload: T;
};

function isEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.protocol === PROTOCOL &&
    typeof candidate.requestId === 'string' &&
    typeof candidate.type === 'string' &&
    typeof candidate.nonce === 'string' &&
    'payload' in candidate
  );
}

function errorDetails(error: unknown) {
  if (error instanceof GamePlatformError) return { code: error.code, message: error.message };
  return { code: 'SDK_ERROR', message: error instanceof Error ? error.message : 'SDK 操作失败' };
}

export function resolveAssetUrl(origin: string, context: PlatformContext, packageId: string, relativePath: string): string {
  if (!/^[a-z][a-z0-9-]{2,47}$/.test(packageId)) throw new GamePlatformError('素材包 ID 无效', 'INVALID_ASSET');
  const parts = relativePath.split('/');
  if (
    !relativePath ||
    parts.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes('\0'))
  ) {
    throw new GamePlatformError('素材相对路径无效', 'INVALID_ASSET_PATH');
  }
  const asset = context.assets.find(item => item.id === packageId);
  if (!asset) throw new GamePlatformError('当前发行版本未声明该素材包', 'ASSET_NOT_DECLARED');
  return new URL(
    `/api/v1/runtime/${encodeURIComponent(context.gameId)}/${encodeURIComponent(context.release)}` +
      `/assets/${encodeURIComponent(asset.id)}/${encodeURIComponent(asset.version)}/` +
      parts.map(encodeURIComponent).join('/'),
    origin,
  ).toString();
}

export function createGamePlatform(options: GamePlatformOptions = {}): GamePlatform {
  const win = options.window ?? (typeof window === 'undefined' ? undefined : window);
  if (!win) throw new GamePlatformError('SDK 必须在游戏 iframe 内运行', 'SDK_NOT_IN_BROWSER');
  const location = options.location ?? win.location;
  let origin = location.origin;
  if (!origin || origin === 'null') {
    try {
      origin = new URL(location.href).origin;
    } catch {
      origin = '';
    }
  }
  const query = new URLSearchParams(location.search || (() => {
    try {
      return new URL(location.href).search;
    } catch {
      return '';
    }
  })());
  const nonce = options.nonce ?? query.get('gp_nonce') ?? '';
  const hostOrigin = options.hostOrigin ?? query.get('gp_host') ?? '';
  const fetcher = options.fetch ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  const randomId = options.randomUUID ?? (() => {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  });
  const readyTimeoutMs = options.readyTimeoutMs ?? 15_000;

  let state: 'waiting' | 'exchanging' | 'ready' | 'closed' = 'waiting';
  let context: PlatformContext | undefined;
  let token: string | undefined;
  let expiresAt = 0;
  let adapter: BackupAdapter | undefined;
  let readyPromise: Promise<PlatformContext> | undefined;
  let resolveReady: ((value: PlatformContext) => void) | undefined;
  let rejectReady: ((reason: unknown) => void) | undefined;
  let readyInterval: ReturnType<typeof setInterval> | undefined;
  let readyTimeout: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let listening = false;

  const urlFor = (path: string) => new URL(`/api/v1${path}`, origin).toString();
  const post = (type: string, payload: unknown, requestId = randomId()) => {
    if (!hostOrigin) return;
    win.parent.postMessage({ protocol: PROTOCOL, requestId, type, nonce, payload } satisfies Envelope, hostOrigin);
  };
  const failReady = (error: unknown) => {
    if (state === 'closed') return;
    state = 'closed';
    clearReadyLoop();
    rejectReady?.(error);
    post('gp.sdk.error', errorDetails(error));
  };
  const clearReadyLoop = () => {
    if (readyInterval !== undefined) clearInterval(readyInterval);
    if (readyTimeout !== undefined) clearTimeout(readyTimeout);
    readyInterval = undefined;
    readyTimeout = undefined;
  };
  const readJson = async (response: Response): Promise<unknown> => {
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      data = undefined;
    }
    if (!response.ok) {
      const value = data && typeof data === 'object' ? (data as { message?: unknown; code?: unknown }) : {};
      throw new GamePlatformError(
        typeof value.message === 'string' ? value.message : '平台请求失败',
        typeof value.code === 'string' ? value.code : `HTTP_${response.status}`,
        response.status,
      );
    }
    return data;
  };
  const requestJson = async (path: string, method = 'GET', body?: unknown): Promise<unknown> => {
    if (!token) throw new GamePlatformError('SDK 尚未完成握手', 'SDK_NOT_READY');
    if (expiresAt && Date.now() >= expiresAt) {
      throw new GamePlatformError('游戏会话已过期，请重新开始游戏', 'UNAUTHENTICATED', 401);
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetcher!(urlFor(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
    });
    return readJson(response);
  };
  const ensureReady = async () => {
    const ctx = await ready();
    if (!ctx || !token) throw new GamePlatformError('SDK 尚未完成握手', 'SDK_NOT_READY');
    return { ctx, token };
  };
  const sendHeartbeat = async () => {
    if (state !== 'ready' || !context || !token) return;
    const foreground = typeof document === 'undefined' ? true : document.visibilityState !== 'hidden';
    try {
      await requestJson(`/play-sessions/${encodeURIComponent(context.sessionId)}/heartbeat`, 'POST', { foreground });
    } catch {
      // The trusted shell also heartbeats with the portal session; a transient
      // SDK failure must not break the game or double-count time.
    }
  };
  const startHeartbeat = (intervalMs: number) => {
    if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => void sendHeartbeat(), Math.max(1000, intervalMs));
  };

  const exchange = async (payload: { ticket?: unknown; sessionId?: unknown }) => {
    if (!fetcher) return failReady(new GamePlatformError('缺少 fetch 环境', 'SDK_NOT_IN_BROWSER'));
    try {
      if (typeof payload.ticket !== 'string' || typeof payload.sessionId !== 'string') {
        throw new GamePlatformError('启动消息缺少票据或会话', 'SDK_PROTOCOL_ERROR');
      }
      const response = await fetcher(urlFor('/launch/exchange'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: payload.ticket, sessionId: payload.sessionId }),
        credentials: 'omit',
        cache: 'no-store',
      });
      const data = (await readJson(response)) as {
        token?: unknown;
        expiresAt?: unknown;
        heartbeatIntervalMs?: unknown;
        context?: PlatformContext;
      };
      if (
        !data ||
        typeof data.token !== 'string' ||
        !data.context ||
        typeof data.context.sessionId !== 'string' ||
        typeof data.context.gameId !== 'string'
      ) {
        throw new GamePlatformError('启动票据交换响应无效', 'SDK_PROTOCOL_ERROR');
      }
      token = data.token;
      expiresAt = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : 0;
      context = data.context;
      state = 'ready';
      clearReadyLoop();
      startHeartbeat(typeof data.heartbeatIntervalMs === 'number' ? data.heartbeatIntervalMs : 30_000);
      resolveReady?.(context);
      post('gp.sdk.initialized', { context });
    } catch (error) {
      failReady(error);
    }
  };

  const restoreFromHost = async (requestId: string, payload: unknown) => {
    try {
      const value = (payload ?? {}) as { sourceId?: unknown; backupId?: unknown };
      if (typeof value.sourceId !== 'string' || typeof value.backupId !== 'string') {
        throw new GamePlatformError('恢复请求缺少 sourceId 或 backupId', 'SDK_PROTOCOL_ERROR');
      }
      await backupApi.restore(value.sourceId, value.backupId);
      post('gp.sdk.response', { ok: true }, requestId);
    } catch (error) {
      post('gp.sdk.response', { ok: false, error: errorDetails(error) }, requestId);
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== win.parent || event.origin !== hostOrigin) return;
    if (!isEnvelope(event.data) || event.data.nonce !== nonce) return;
    if (event.data.type === 'gp.host.launch') {
      if (state !== 'waiting') return;
      state = 'exchanging';
      clearReadyLoop();
      void exchange((event.data.payload ?? {}) as { ticket?: unknown; sessionId?: unknown });
    } else if (event.data.type === 'gp.host.backup.restore' && state === 'ready') {
      void restoreFromHost(event.data.requestId, event.data.payload);
    }
  };

  const ready = (): Promise<PlatformContext> => {
    if (readyPromise) return readyPromise;
    if (state === 'closed') return Promise.reject(new GamePlatformError('SDK 已关闭', 'SDK_CLOSED'));
    readyPromise = new Promise<PlatformContext>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    if (!hostOrigin || !nonce) {
      failReady(new GamePlatformError('URL 缺少 gp_host 或 gp_nonce，必须从平台播放壳启动', 'SDK_HANDSHAKE_CONFIG'));
      return readyPromise;
    }
    if (!fetcher) {
      failReady(new GamePlatformError('缺少 fetch 环境', 'SDK_NOT_IN_BROWSER'));
      return readyPromise;
    }
    if (!listening) {
      win.addEventListener('message', onMessage);
      listening = true;
    }
    const sendReady = () => {
      if (state === 'waiting') post('gp.sdk.ready', { sdkVersion: SDK_VERSION });
    };
    readyInterval = setInterval(sendReady, 500);
    readyTimeout = setTimeout(() => {
      if (state === 'waiting') failReady(new GamePlatformError('等待平台启动超时', 'SDK_READY_TIMEOUT'));
    }, Math.max(100, readyTimeoutMs));
    sendReady();
    return readyPromise;
  };

  const requireCapability = (ctx: PlatformContext, capability: string) => {
    if (!ctx.capabilities.includes(capability)) {
      throw new GamePlatformError(`游戏发行未声明 ${capability} 能力`, 'FORBIDDEN', 403);
    }
  };

  const backupApi: GamePlatform['backup'] = {
    registerAdapter(nextAdapter) {
      adapter = nextAdapter;
    },
    async create(sourceId) {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'backup');
      if (!adapter) throw new GamePlatformError('游戏尚未注册备份适配器', 'BACKUP_ADAPTER_MISSING');
      const blob = await adapter.export(sourceId);
      if (!(blob instanceof Blob)) throw new GamePlatformError('备份适配器必须返回 Blob', 'BACKUP_ADAPTER_INVALID');
      const created = (await requestJson('/backups', 'POST', { sourceId })) as { backupId?: unknown; uploadToken?: unknown };
      if (typeof created.backupId !== 'string' || typeof created.uploadToken !== 'string') {
        throw new GamePlatformError('备份创建响应无效', 'SDK_PROTOCOL_ERROR');
      }
      const response = await fetcher!(urlFor(`/backups/${encodeURIComponent(created.backupId)}/content`), {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${created.uploadToken}`,
          'Content-Type': 'application/octet-stream',
        },
        body: blob,
        credentials: 'omit',
        cache: 'no-store',
      });
      await readJson(response);
      return { backupId: created.backupId };
    },
    async list(sourceId) {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'backup');
      const suffix = sourceId ? `?sourceId=${encodeURIComponent(sourceId)}` : '';
      const data = (await requestJson(`/backups${suffix}`)) as { backups?: BackupInfo[] };
      return data.backups ?? [];
    },
    async restore(sourceId, backupId) {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'backup');
      if (!adapter) throw new GamePlatformError('游戏尚未注册备份适配器', 'BACKUP_ADAPTER_MISSING');
      const response = await fetcher!(urlFor(`/backups/${encodeURIComponent(backupId)}/content`), {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'omit',
        cache: 'no-store',
      });
      if (!response.ok) await readJson(response);
      const blob = await response.blob();
      await adapter.restore(sourceId, blob);
    },
  };

  const achievementsApi: GamePlatform['achievements'] = {
    async unlock(id) {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'achievements');
      await requestJson(`/achievements/${encodeURIComponent(id)}/unlock`, 'POST', {});
    },
    async list() {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'achievements');
      const data = (await requestJson('/achievements')) as { achievements?: AchievementState[] };
      return data.achievements ?? [];
    },
  };

  return {
    ready,
    getContext() {
      if (!context || state !== 'ready') throw new GamePlatformError('SDK 尚未完成握手', 'SDK_NOT_READY');
      return context;
    },
    backup: backupApi,
    achievements: achievementsApi,
    assets: {
      resolve(packageId, relativePath) {
        if (!context) throw new GamePlatformError('SDK 尚未完成握手', 'SDK_NOT_READY');
        return resolveAssetUrl(origin, context, packageId, relativePath);
      },
    },
    close() {
      clearReadyLoop();
      if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
      if (listening) {
        win.removeEventListener('message', onMessage);
        listening = false;
      }
      if (state !== 'closed') state = 'closed';
    },
  };
}
