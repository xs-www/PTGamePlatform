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

`BackupInfo` 仅 id、sourceId、release、createdAt、bytes、checksum、availability；`AchievementState` 为成就 ID+解锁时间；`RoomInfo` 包括 roomId、joinCode（只发授权成员）、成员、host、release、stage；`RoomMessage` 由服务器附加 senderId、seq、type、payload 等。不同引擎不得直接依赖平台内部 DTO 或 SQL。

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
| POST /ws-ticket | 换取短时一次性连接票据 |
| GET /ws | WSS 连接，协议 `gp.v1`；在认证窗口内首帧提交票据 |

不使用通用全局玩家数据 API。错误统一 `{ code, message, requestId }`，错误码包括 `UNAUTHENTICATED`, `FORBIDDEN`, `VERSION_LOCKED`, `RELEASE_CHANGED`, `QUOTA_EXCEEDED`, `NAS_OFFLINE`, `BACKUP_UNAVAILABLE`, `INVALID_PACKAGE`, `RATE_LIMITED`。所有写操作具备幂等键或天然唯一约束；响应超时不得假定操作未执行。

## 5. 实时联机与时长

房间由 game_id + active_release 绑定，随机高熵邀请码、限流猜测、人数上限、可关闭、创建者离开后选继任或关闭。平台校验成员和消息限制（默认 16 KiB/条、20 条/秒/玩家，按游戏调整），不解析玩法逻辑、不承诺强一致帧同步、不为转发模式保存权威游戏状态。心跳/断线重连后获取房间状态；更新时冻结新加入、通知结束会话、失效旧票据，关闭旧版房间。复杂游戏使用常驻 authoritative server，服务端通过私有作用域凭据验证玩家票据；禁止相信客户端提交的 userId 或成就声明用于安全关键逻辑。

时长由可信平台播放壳每 30 秒心跳，结合页面可见性、暂停及服务器时间计算；无心跳最多补记一个间隔，单用户同一游戏同时多个会话不重复累加。记录游戏是否处于前台，而非声称精确活跃操作时长。独立后端可补充在线统计。不可用时明确标注估计值。

## 6. 演进与测试

主版本变化需迁移；新增可选方法向后兼容。发布 Playwright 跨源/双设备示例、HTML5 demo、Cocos adapter 示例；Godot 后续通过 JavaScript bridge 适配同一协议。禁止 SDK 硬编码生产域名，禁止仅靠 SDK 校验权限。好友后续通过平台提供，不是游戏接入前置条件。

参考：https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
