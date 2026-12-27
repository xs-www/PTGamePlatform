// @static-doc
// 作用：浏览器/ESM 游戏 SDK：跨源握手、内存会话令牌、备份 adapter、成就、素材 URL 与 M4 房间/实时转发。
//
// ## 契约与约束
// - ready 只处理来自 window.parent、预期门户 origin 且 nonce 匹配的 gp.v1 消息。
// - 启动票据由 gp.host.launch 送达并只用于换取内存 token；token 不进 URL 或持久存储。
// - backup.create 先调用 adapter.export 得到 Blob，再以短期 uploadToken 上传原始字节。
// - rooms.create/join 后用同一 token 换取一次性 WS 票据；断线仅在房间重连窗口内自动重连，不重放消息。
// - 服务器填入的 senderId/seq/sentAt 是只读事实；客户端只发送 type/payload，不提交成员身份。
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
  /** dedicated 发行由平台分配的同源服务器入口（/game-api）。 */
  server?: { path: string; protocolVersion: string };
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

export type RoomConnectionState = 'connected' | 'reconnecting' | 'closed';

export type RoomMember = {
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
  members: RoomMember[];
  release: string;
  stage: string | null;
  state: 'open' | 'closed';
  closedReason: string | null;
  maxPlayers: number;
  reconnectSeconds: number;
  maxMessageBytes: number;
  messagesPerSecond: number;
  createdAt: string;
  /** SDK 本地视图：是否已认证 WS；重连期间保留最后一次服务器快照。 */
  connection?: RoomConnectionState;
};

export type RoomMessage = {
  roomId: string;
  seq: number;
  senderId: string;
  senderName: string;
  type: string;
  payload: unknown;
  sentAt: string;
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
  rooms: {
    create(): Promise<RoomInfo>;
    join(inviteCode: string): Promise<RoomInfo>;
    leave(): Promise<void>;
    onState(handler: (room: RoomInfo) => void): () => void;
  };
  realtime: {
    send(type: string, payload: unknown): Promise<void>;
    onMessage(handler: (message: RoomMessage) => void): () => void;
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
  webSocket?: typeof WebSocket;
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
  const WebSocketCtor = options.webSocket ?? (typeof WebSocket === 'function' ? WebSocket : undefined);
  let room: RoomInfo | undefined;
  let socket: WebSocket | undefined;
  let connectTask: Promise<RoomInfo> | undefined;
  let roomLeaving = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDeadline = 0;
  const roomHandlers = new Set<(value: RoomInfo) => void>();
  const messageHandlers = new Set<(message: RoomMessage) => void>();
  const pendingAcks = new Map<
    string,
    { resolve: () => void; reject: (error: GamePlatformError) => void; timer: ReturnType<typeof setTimeout> }
  >();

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

  const emitRoom = (next: RoomInfo) => {
    room = next;
    for (const handler of [...roomHandlers]) {
      try {
        handler(next);
      } catch {
        // A game callback must not break the transport state machine.
      }
    }
  };
  const clearReconnectTimer = () => {
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  };
  const rejectPendingAcks = (error: GamePlatformError) => {
    for (const pending of pendingAcks.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    pendingAcks.clear();
  };
  const isTerminalReconnectError = (error: unknown) => {
    if (!(error instanceof GamePlatformError)) return false;
    return ['ROOM_CLOSED', 'RELEASE_CHANGED', 'ROOM_NOT_FOUND', 'NOT_ROOM_MEMBER', 'UNAUTHENTICATED', 'FORBIDDEN'].includes(
      error.code,
    );
  };
  const markRoomClosed = (reason: string, message: string) => {
    clearReconnectTimer();
    if (!room) return;
    const error = new GamePlatformError(message, reason === 'RELEASE_CHANGED' ? 'RELEASE_CHANGED' : 'ROOM_CLOSED');
    rejectPendingAcks(error);
    emitRoom({ ...room, state: 'closed', connection: 'closed', closedReason: reason });
  };
  const isRoomInfo = (value: unknown): value is RoomInfo => {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<RoomInfo>;
    return (
      typeof candidate.roomId === 'string' &&
      typeof candidate.gameId === 'string' &&
      Array.isArray(candidate.members) &&
      (candidate.state === 'open' || candidate.state === 'closed')
    );
  };
  const handleRoomMessage = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const candidate = value as Partial<RoomMessage>;
    if (
      typeof candidate.roomId !== 'string' ||
      !room ||
      candidate.roomId !== room.roomId ||
      typeof candidate.seq !== 'number' ||
      typeof candidate.senderId !== 'string' ||
      typeof candidate.type !== 'string' ||
      typeof candidate.sentAt !== 'string'
    ) {
      return;
    }
    const message: RoomMessage = {
      roomId: candidate.roomId,
      seq: candidate.seq,
      senderId: candidate.senderId,
      senderName: typeof candidate.senderName === 'string' ? candidate.senderName : '',
      type: candidate.type,
      payload: candidate.payload,
      sentAt: candidate.sentAt,
    };
    for (const handler of [...messageHandlers]) {
      try {
        handler(message);
      } catch {
        // Isolate game callbacks from the WebSocket reader.
      }
    }
  };
  const resolveAck = (requestId: unknown) => {
    if (typeof requestId !== 'string') return;
    const pending = pendingAcks.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingAcks.delete(requestId);
    pending.resolve();
  };
  const rejectAck = (requestId: unknown, value: unknown) => {
    if (typeof requestId !== 'string') return;
    const pending = pendingAcks.get(requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingAcks.delete(requestId);
    const body = value && typeof value === 'object' ? (value as { code?: unknown; message?: unknown }) : {};
    pending.reject(
      new GamePlatformError(
        typeof body.message === 'string' ? body.message : '实时消息发送失败',
        typeof body.code === 'string' ? body.code : 'RELAY_ERROR',
      ),
    );
  };

  const websocketUrl = () => {
    const url = new URL('/api/v1/ws', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.toString();
  };
  const scheduleReconnect = () => {
    if (roomLeaving || state === 'closed' || !room || room.state !== 'open' || reconnectTimer !== undefined || connectTask) return;
    if (!reconnectDeadline) reconnectDeadline = Date.now() + Math.max(0, room.reconnectSeconds ?? 0) * 1000;
    if (Date.now() >= reconnectDeadline) {
      rejectPendingAcks(new GamePlatformError('实时连接已断开', 'REALTIME_DISCONNECTED'));
      emitRoom({ ...room, connection: 'closed' });
      return;
    }
    const delay = Math.min(3000, 250 * 2 ** Math.min(reconnectAttempt, 4));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void attemptReconnect();
    }, Math.min(delay, Math.max(0, reconnectDeadline - Date.now())));
  };
  const handleSocketClosed = () => {
    rejectPendingAcks(new GamePlatformError('实时连接已断开', 'REALTIME_DISCONNECTED'));
    if (roomLeaving || !room || room.state !== 'open') return;
    if (state === 'closed') {
      emitRoom({ ...room, connection: 'closed' });
      return;
    }
    reconnectAttempt = 0;
    reconnectDeadline = Date.now() + Math.max(0, room.reconnectSeconds ?? 0) * 1000;
    emitRoom({ ...room, connection: 'reconnecting' });
    if ((room.reconnectSeconds ?? 0) > 0) scheduleReconnect();
    else emitRoom({ ...room, connection: 'closed' });
  };
  const connectSocketOnce = async (roomId: string): Promise<RoomInfo> => {
    if (!WebSocketCtor) throw new GamePlatformError('当前环境不支持 WebSocket', 'WEBSOCKET_UNAVAILABLE');
    const issued = (await requestJson('/ws-ticket', 'POST', { roomId })) as { ticket?: unknown };
    if (typeof issued.ticket !== 'string') {
      throw new GamePlatformError('WS 票据响应无效', 'SDK_PROTOCOL_ERROR');
    }
    if (!room || room.roomId !== roomId || room.state !== 'open' || roomLeaving) {
      throw new GamePlatformError('房间已关闭', 'ROOM_CLOSED');
    }
    const ws = new WebSocketCtor(websocketUrl());
    socket = ws;
    return await new Promise<RoomInfo>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new GamePlatformError('实时连接认证超时', 'REALTIME_CONNECT_TIMEOUT'));
        if (socket === ws) socket = undefined;
        try {
          ws.close(1000, 'CONNECT_TIMEOUT');
        } catch {
          // The close event handles cleanup if the socket was already closed.
        }
      }, 15_000);
      const finish = (outcome: { value: RoomInfo } | { error: unknown }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if ('value' in outcome) resolve(outcome.value);
        else reject(outcome.error);
      };
      ws.onopen = () => {
        if (socket !== ws) {
          ws.close(1000, 'STALE');
          return;
        }
        ws.send(JSON.stringify({ protocol: PROTOCOL, type: 'auth', ticket: issued.ticket }));
      };
      ws.onmessage = (event: MessageEvent) => {
        if (socket !== ws) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== 'object') return;
        const frame = parsed as { protocol?: unknown; type?: unknown; requestId?: unknown; payload?: unknown };
        if (frame.protocol !== PROTOCOL) return;
        if (frame.type === 'room.state' && isRoomInfo(frame.payload) && frame.payload.roomId === roomId) {
          const next: RoomInfo = { ...frame.payload, connection: 'connected' };
          emitRoom(next);
          finish({ value: next });
        } else if (frame.type === 'room.message') {
          handleRoomMessage(frame.payload);
        } else if (frame.type === 'relay.ack') {
          resolveAck(frame.requestId);
        } else if (frame.type === 'relay.error') {
          rejectAck(frame.requestId, frame.payload);
        } else if (frame.type === 'auth.error') {
          const body = frame.payload && typeof frame.payload === 'object' ? (frame.payload as { code?: unknown; message?: unknown }) : {};
          finish({
            error: new GamePlatformError(
              typeof body.message === 'string' ? body.message : '实时连接认证失败',
              typeof body.code === 'string' ? body.code : 'REALTIME_AUTH_FAILED',
            ),
          });
        } else if (frame.type === 'room.closed') {
          const body = frame.payload && typeof frame.payload === 'object' ? (frame.payload as { roomId?: unknown; reason?: unknown }) : {};
          if (body.roomId !== roomId) return;
          const reason = typeof body.reason === 'string' ? body.reason : 'ROOM_CLOSED';
          const message = reason === 'RELEASE_CHANGED' ? '游戏版本已更新，请重新开始游戏' : '房间已关闭';
          finish({ error: new GamePlatformError(message, reason === 'RELEASE_CHANGED' ? 'RELEASE_CHANGED' : 'ROOM_CLOSED') });
          socket = undefined;
          markRoomClosed(reason, message);
        }
      };
      ws.onerror = () => {
        // The browser follows error with close; cleanup happens there.
      };
      ws.onclose = event => {
        if (socket !== ws) return;
        socket = undefined;
        if (!settled) {
          finish({ error: new GamePlatformError('实时连接已关闭', 'REALTIME_DISCONNECTED') });
        }
        clearReconnectTimer();
        reconnectAttempt = 0;
        if (event.code === 4000) {
          if (room) emitRoom({ ...room, state: 'closed', closedReason: 'LEFT', connection: 'closed' });
          return;
        }
        if (event.code === 4001) {
          markRoomClosed('REPLACED', '房间已在另一个连接中打开');
          return;
        }
        if (event.code === 4002) {
          markRoomClosed(room?.closedReason ?? 'ROOM_CLOSED', '房间已关闭');
          return;
        }
        handleSocketClosed();
        scheduleReconnect();
      };
    });
  };
  const ensureConnection = (roomId: string) => {
    if (socket && socket.readyState === 1 && room?.connection === 'connected') return Promise.resolve(room);
    if (connectTask) return connectTask;
    connectTask = connectSocketOnce(roomId).finally(() => {
      connectTask = undefined;
    });
    return connectTask;
  };
  const attemptReconnect = async () => {
    if (roomLeaving || state === 'closed' || !room || room.state !== 'open') return;
    if (Date.now() >= reconnectDeadline) {
      handleSocketClosed();
      return;
    }
    reconnectAttempt++;
    try {
      await ensureConnection(room.roomId);
      reconnectAttempt = 0;
      reconnectDeadline = 0;
    } catch (error) {
      if (isTerminalReconnectError(error)) {
        const failure = error as GamePlatformError;
        const message =
          failure.code === 'RELEASE_CHANGED'
            ? '游戏版本已更新，请重新开始游戏'
            : failure.code === 'FORBIDDEN'
              ? '房间连接来源或权限无效'
              : '已不在房间中，请重新加入';
        markRoomClosed(failure.code, message);
        return;
      }
      scheduleReconnect();
    }
  };
  const attachRoom = async (info: RoomInfo): Promise<RoomInfo> => {
    clearReconnectTimer();
    rejectPendingAcks(new GamePlatformError('房间已切换', 'ROOM_SWITCHED'));
    roomLeaving = false;
    reconnectAttempt = 0;
    reconnectDeadline = 0;
    const previous = socket;
    socket = undefined;
    if (previous && previous.readyState < 2) previous.close(1000, 'ROOM_SWITCHED');
    emitRoom({ ...info, connection: 'reconnecting' });
    try {
      return await ensureConnection(info.roomId);
    } catch (error) {
      if (isTerminalReconnectError(error) || error instanceof GamePlatformError && error.code === 'WEBSOCKET_UNAVAILABLE') {
        const failure = error as GamePlatformError;
        markRoomClosed(failure.code, failure.message);
      } else {
        if (!reconnectDeadline) reconnectDeadline = Date.now() + Math.max(0, info.reconnectSeconds ?? 0) * 1000;
        scheduleReconnect();
      }
      return room ?? { ...info, connection: 'reconnecting' };
    }
  };

  const roomsApi: GamePlatform['rooms'] = {
    async create() {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'rooms');
      requireCapability(ctx, 'realtime');
      const info = (await requestJson('/rooms', 'POST', {})) as RoomInfo;
      if (!isRoomInfo(info)) throw new GamePlatformError('创建房间响应无效', 'SDK_PROTOCOL_ERROR');
      return attachRoom(info);
    },
    async join(inviteCode) {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'rooms');
      requireCapability(ctx, 'realtime');
      if (typeof inviteCode !== 'string' || !inviteCode.trim()) {
        throw new GamePlatformError('请输入邀请码', 'INVALID_INVITE_CODE');
      }
      const info = (await requestJson('/rooms/join', 'POST', { code: inviteCode })) as RoomInfo;
      if (!isRoomInfo(info)) throw new GamePlatformError('加入房间响应无效', 'SDK_PROTOCOL_ERROR');
      return attachRoom(info);
    },
    async leave() {
      if (!room) return;
      const current = room;
      roomLeaving = true;
      clearReconnectTimer();
      rejectPendingAcks(new GamePlatformError('已离开房间', 'ROOM_LEFT'));
      try {
        await requestJson(`/rooms/${encodeURIComponent(current.roomId)}/leave`, 'POST', {});
      } catch (error) {
        roomLeaving = false;
        if (current.state === 'open') {
          if (!reconnectDeadline) reconnectDeadline = Date.now() + Math.max(0, current.reconnectSeconds ?? 0) * 1000;
          scheduleReconnect();
        }
        throw error;
      }
      const previous = socket;
      socket = undefined;
      if (previous && previous.readyState < 2) previous.close(1000, 'LEFT');
      emitRoom({ ...current, state: 'closed', closedReason: 'LEFT', connection: 'closed' });
    },
    onState(handler) {
      roomHandlers.add(handler);
      if (room) {
        try {
          handler(room);
        } catch {
          // Listener exceptions stay within the game.
        }
      }
      return () => roomHandlers.delete(handler);
    },
  };

  const realtimeApi: GamePlatform['realtime'] = {
    async send(type, payload) {
      const { ctx } = await ensureReady();
      requireCapability(ctx, 'realtime');
      if (
        !room ||
        room.state !== 'open' ||
        room.connection !== 'connected' ||
        !socket ||
        socket.readyState !== 1
      ) {
        throw new GamePlatformError('尚未连接房间，消息未发送', 'REALTIME_NOT_CONNECTED');
      }
      if (typeof type !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(type)) {
        throw new GamePlatformError('实时消息 type 无效', 'INVALID_MESSAGE_TYPE');
      }
      let payloadText: string;
      try {
        payloadText = JSON.stringify(payload === undefined ? null : payload);
      } catch {
        throw new GamePlatformError('实时消息 payload 必须可序列化为 JSON', 'INVALID_MESSAGE_PAYLOAD');
      }
      if (payloadText === undefined) payloadText = 'null';
      const requestId = randomId();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingAcks.delete(requestId);
          reject(new GamePlatformError('等待服务器确认超时', 'RELAY_ACK_TIMEOUT'));
        }, 10_000);
        pendingAcks.set(requestId, { resolve, reject, timer });
        try {
          socket!.send(
            JSON.stringify({
              protocol: PROTOCOL,
              type: 'relay',
              requestId,
              payload: { type, payload: payload === undefined ? null : payload },
            }),
          );
        } catch {
          clearTimeout(timer);
          pendingAcks.delete(requestId);
          reject(new GamePlatformError('实时连接已断开', 'REALTIME_DISCONNECTED'));
        }
      });
    },
    onMessage(handler) {
      messageHandlers.add(handler);
      return () => messageHandlers.delete(handler);
    },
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
    rooms: roomsApi,
    realtime: realtimeApi,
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
      roomLeaving = true;
      clearReconnectTimer();
      rejectPendingAcks(new GamePlatformError('SDK 已关闭', 'SDK_CLOSED'));
      const previous = socket;
      socket = undefined;
      if (previous && previous.readyState < 2) previous.close(1000, 'SDK_CLOSED');
      if (state !== 'closed') state = 'closed';
    },
  };
}
