# GamePlatform SDK 接口规范 v1（草案）

## 1. 目的与原则

SDK 是轻量 TypeScript/JavaScript 库（ESM + 可选浏览器 bundle），Cocos 直接通过 TS adapter 调用，不依赖 React、引擎或 Docker。平台不实现任何游戏规则，不解析存档，不提供全平台市场。未集成 SDK 的静态游戏仍可启动，但对应能力不保证。

## 2. 启动与鉴权

玩家从受信播放壳启动：Core 校验权限和 release，创建 play_session、单次 launch ticket（60 秒、绑定 player/game/release/会话/目的 origin），返回 iframe URL 和票据。播放壳等待 SDK `ready`，验证 event.origin、event.source 及 nonce，使用精确 targetOrigin 回传票据。SDK 以 HTTPS POST 换取短时游戏会话令牌（建议 15 分钟，允许受控续期），只能调用注册能力和当前游戏数据。禁止把令牌放 URL、日志或持久存储；平台登录 Cookie 不进入游戏 origin。离开及退出时尽力撤销会话，服务器 TTL 兜底。

消息信封 `protocol`, `requestId`, `type`, `nonce`, `payload`；协议主版本不兼容拒绝，JSON schema 校验，超时/重复请求处理。独立全屏仍使用同一播放壳。SDK 不信任任意 iframe 消息。

## 3. 公共接口（伪 TypeScript）

```ts
interface PlatformContext {
  player: { id: string; displayName: string };
  gameId: string;
  release: string;
  sessionId: string;
  capabilities: string[];
  server?: { path: '/game-api'; protocolVersion: string };
}

interface BackupAdapter {
  export(sourceId: string): Promise<Blob>;
  restore(sourceId: string, payload: Blob): Promise<void>;
}

interface GamePlatform {
  ready(): Promise<PlatformContext>;
  getContext(): PlatformContext;
  backup: {
    registerAdapter(adapter: BackupAdapter): void;
    create(sourceId: string): Promise<{ backupId: string }>;
    list(sourceId: string): Promise<BackupInfo[]>;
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
  assets: { resolve(packageId: string, relativePath: string): string };
}
```

`BackupInfo` 仅 id、sourceId、release、createdAt、bytes、checksum、availability；`AchievementState` 为成就 ID+解锁时间；`RoomInfo` 包括 roomId、gameId、joinCode（只发授权成员，另有 inviteExpiresAt）、成员（含角色/在线/最后可见时间）、host、release、stage、state/closedReason 与快照的 maxPlayers/reconnectSeconds/maxMessageBytes/messagesPerSecond；SDK 本地附加 `connection: 'connected' | 'reconnecting' | 'closed'`。`RoomMessage` 由服务器附加 roomId、senderId、senderName、seq、sentAt、type、payload。不同引擎不得直接依赖平台内部 DTO 或 SQL。

备份 adapter 是必要桥接：游戏声明自身不透明存档目录或逻辑集合，游戏负责打包及恢复、文件格式、多槽、同步冲突、兼容、原子写。服务器仅存原始 bytes，不把 blob 解包；恢复前展示版本/时间并由游戏确认是否兼容。容器/DB 备份由服务器端钩子处理，不将整世界数据提供普通玩家下载。

## 4. REST/WS 契约

以下为逻辑路由（基址 `/api/v1`）：

| 路由 | 功能 |
|---|---|
| POST /launch/exchange | 单次票据换令牌 |
| POST /play-sessions/{id}/heartbeat | 可信播放壳上报前台状态；SDK 可补充活动事件 |
| POST /backups | 创建元数据，获短期流式上传凭据 |
| PUT /backups/{id}/content | 上传原始数据，校验，提交 immutable 对象 |
| GET /backups?sourceId=... | 当前玩家当前游戏备份列表 |
| GET /backups/{id}/content | 备份下载（所有权/可用性核验） |
| POST /achievements/{id}/unlock | 幂等解锁，验证游戏定义 |
| POST /rooms | 创建房间 |
| POST /rooms/join | 兑换邀请码 |
| POST /rooms/{id}/leave | 离开 |
| GET /rooms/{id} | 当前成员读取房间与成员状态（非成员 404） |
| POST /ws-ticket | 换取短时一次性连接票据 |
| WS /ws | 同 game origin 的 WebSocket（Docker 仍为 `:28600`），协议 `gp.v1`；在认证窗口内首帧提交票据 |

不使用通用全局玩家数据 API。错误统一 `{ code, message, requestId }`，错误码包括 `UNAUTHENTICATED`, `FORBIDDEN`, `VERSION_LOCKED`, `RELEASE_CHANGED`, `QUOTA_EXCEEDED`, `NAS_OFFLINE`, `BACKUP_UNAVAILABLE`, `INVALID_PACKAGE`, `RATE_LIMITED`。所有写操作具备幂等键或天然唯一约束；响应超时不得假定操作未执行。

## 5. 实时联机与时长

房间由 game_id + active_release 绑定，随机高熵邀请码（SHA-256 存库，猜错按用户限流）、人数上限、可关闭、创建者离开后选继任或关闭。平台校验成员和消息限制（manifest 的 `room.maxMessageBytes` 默认 16 KiB/条、`room.messagesPerSecond` 默认 20 条/秒/玩家），不解析玩法逻辑、不承诺强一致帧同步、不为转发模式保存权威游戏状态。心跳/断线重连后获取房间状态；重连窗口内保留成员和房主身份，窗口到期由最早加入的其他成员继任或关闭房间。发布更新时在事务中关闭旧房间、结束旧游玩会话并撤销 SDK 令牌，向连接发送 `room.closed(reason=RELEASE_CHANGED)` 并拒绝旧 WS 票据。复杂游戏使用常驻 authoritative server，服务端通过私有作用域凭据验证玩家票据；禁止相信客户端提交的 userId 或成就声明用于安全关键逻辑。

### 5.1 M4 房间 HTTP 与票据

- `POST /rooms`（Bearer、同 game origin）创建平台房间；只能使用 `relay` + `rooms` + `realtime` 的 active release，成功返回 `RoomInfo`。已有开放房间成员再创建返回 409 `ROOM_ALREADY_JOINED`。
- `POST /rooms/join` body `{code}` 兑换邀请码；大小写/连字符可归一化。邀请码错误或过期统一 404 `ROOM_INVITE_INVALID`，满员 409 `ROOM_FULL`，重复猜测 429 `RATE_LIMITED`；同房间现有成员重试幂等。
- `POST /rooms/{id}/leave` 幂等离开；房主离开时把角色交给最早加入的其他活跃成员，无继任则 `state=closed, closedReason=EMPTY`。`GET /rooms/{id}` 只允许当前成员。
- `POST /ws-ticket` body `{roomId}` 返回短时（默认 30s）**一次性** WS 票据；签发时再次检查 SDK 会话、房间成员、`gameId`、`releaseId` 与 `release.active`。票据只存 SHA-256。

### 5.2 WebSocket 协议 `gp.v1`

- 连接同 game origin 的 `/api/v1/ws`（不把票据放 URL）。连接后 `WS_AUTH_TIMEOUT_SECONDS`（默认 5s）内首帧必须为：

  ```json
  { "protocol": "gp.v1", "type": "auth", "ticket": "<一次性票据>" }
  ```

  服务端校验 Origin 等于房间 game origin、票据未用未过期、SDK 会话仍有效、房间开启、成员未离开、release 仍为 active；失败发 `auth.error`（`{code,message}`）后关闭。成功发送 `room.state`（`RoomInfo`）。
- 客户端发送：`{ "protocol":"gp.v1", "type":"relay", "requestId":"...", "payload":{ "type":"move", "payload":{...} } }`。`type` 匹配 `^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$`，`payload` 可为任意 JSON 值。
- 服务器广播 `room.message`（`RoomInfo` 同房间成员的 `senderId/senderName/seq/sentAt` 由服务器填写，客户端提交的这些字段被忽略），再向发送者回 `relay.ack`（`requestId` + `seq`）；超限/限速回 `relay.error`（`MESSAGE_TOO_LARGE` / `RATE_LIMITED`）。`seq` 按房间单调递增，但 M4 不持久化、不重放历史消息。
- 其他服务器事件：`room.state`（连接、成员、房主、版本或在线状态变化）、`room.closed`（`{roomId,reason}`，`reason` 可为 `RELEASE_CHANGED`/`EMPTY`）。房间关闭时客户端不得自动重连。
- 同一房间同一用户只保留一条连接；新连接以 close code 4001 替换旧连接。SDK 在 `room.reconnectSeconds` 内自动获取新票据重连并重新获取 `room.state`；重连后游戏需自行请求/重发游戏状态。服务端会关闭重启前遗留的开放房间（成员离开），因为 M4 只保存摘要于 PostgreSQL，在线连接和消息队列在单 Core 内存中。
- 运行时不持久化令牌/票据；Bearer SDK 会话、WS 票据与成员关系均校验 game/release。`rooms.create/join` 返回后 SDK 自动连接 WS，`connection` 变更经 `rooms.onState` 告知游戏。

### 5.3 M5 dedicated 服务入口

- `PlatformContext.server` 仅对 `dedicated` 发行存在：`{ path: '/game-api', protocolVersion }`，值来自与前端同一 release 的 `server.protocolVersion`。SDK 的 `rooms`/`realtime` 平台房间 API 只用于 relay；dedicated 游戏通过同源 `/<server.path>/*` 直接访问自己的常驻服务（WebSocket 同样经此路径）。
- 平台 Caddy 将同源 `/game-api/*` 经受令牌保护的控制器边缘转发到当前 active 游戏容器（去掉 `/game-api` 前缀），不把容器端口发布到宿主。边缘注入可信请求头 `X-GP-Game-Id`、`X-GP-Release`、`X-GP-Protocol-Version`，覆盖客户端伪造值。
- dedicated 客户端应让每个游戏服务请求携带 `X-GP-Client-Release: <context.release>`。边缘若发现该头与当前 active release 不一致，返回 409 `RELEASE_CHANGED`；旧页面在版本切换或旧 SDK 令牌撤销后不能继续写入新服务端。服务端自己的健康检查仍必须验证 release/protocolVersion 一致。
- dedicated 发布仍走 SDK 启动握手和 short-lived ticket；`launch` 只接受 active release，维护期返回 409 `GAME_MAINTENANCE`；旧版本 `launch` 返回 409 `VERSION_LOCKED`。部署失败时旧版本保持 active（或管理员看到 `recovery_required`），维护期间禁止新启动。

时长由可信平台播放壳每 30 秒心跳，结合页面可见性、暂停及服务器时间计算；无心跳最多补记一个间隔，单用户同一游戏同时多个会话不重复累加。记录游戏是否处于前台，而非声称精确活跃操作时长。独立后端可补充在线统计。不可用时明确标注估计值。

## 6. 演进与测试

主版本变化需迁移；新增可选方法向后兼容。发布 Playwright 跨源/双设备示例、HTML5 demo、Cocos adapter 示例；Godot 后续通过 JavaScript bridge 适配同一协议。禁止 SDK 硬编码生产域名，禁止仅靠 SDK 校验权限。好友后续通过平台提供，不是游戏接入前置条件。

参考：https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
