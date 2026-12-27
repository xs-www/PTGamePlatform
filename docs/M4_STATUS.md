# M4 轻量联机实施记录

状态：代码、离线单测、隔离 PostgreSQL HTTP/WS 冒烟与双 Chrome 配置文件真实浏览器验证均已完成（2026-12-26）。Windows 本机 Docker 已重建并应用 M4 迁移，Caddy/健康检查及经网关的 WebSocket 升级已验证；物理手机、真实 Mac/ARM64、真实 NAS 与真实路由器环境仍未验证。

> 后续 M5 已接入 `dedicated` 独立游戏服务；本文件对 relay 的描述仍是当前有效契约，涉及“dedicated 留待 M5”的表述属于 M4 当时边界。

## 1. 已实现

- **relay 发行**：`manifest.mode=relay` 必须声明 `sdkVersion`、能力 `rooms`+`realtime`，`room.provider` 只能为 `platform`（省略同 platform）；`room` 可选 `maxPlayers`（默认 4）、`reconnectSeconds`（默认 30）、`maxMessageBytes`（默认 16384）、`messagesPerSecond`（默认 20）。这些值在创建房间时快照到 `Room`，之后不随 manifest 改值。`dedicated` 仍由 Core 拒绝发布，留待 M5。
- **版本锁定**：relay 只有 active release 可启动，不能固定版本；`StorageService.pin` 返回 409 `VERSION_LOCKED`，门户不显示固定按钮和停用版本启动入口。同一游戏已有发行后不能改变 `mode`。发布新 relay 版本时，事务内关闭该游戏所有开放房间、结束旧版本仍活跃的 `PlaySession`、撤销其 `SdkSession`；提交后立即向旧连接发送 `room.closed`（`reason=RELEASE_CHANGED`）并关闭旧 WS。旧启动票据在 exchange 时拒绝，旧 SDK 令牌返回 401，旧 WS 票据首帧认证被拒绝；每条 relay 消息还复核房间仍开放、成员仍在、release 仍 active。
- **房间控制面**：`POST /api/v1/rooms`、`POST /api/v1/rooms/join`、`GET /api/v1/rooms/:id`、`POST /api/v1/rooms/:id/leave`，全部要求游戏 SDK Bearer、对应 game origin 和 `rooms`/`realtime` 能力。12 位 Base32 邀请码（60-bit，不含易混字符）仅返回给授权成员；数据库只存 SHA-256，明文仅保存在当前 Core 进程内用于成员状态展示。邀请码默认 24h 过期；错误尝试按用户每分钟窗口限流（默认 10 次/分钟），错误统一 404 `ROOM_INVITE_INVALID`；满员 409 `ROOM_FULL`，已在其他开放房间 409 `ROOM_ALREADY_JOINED`。
- **成员/房主**：`room_members` 保存角色、加入时间、`leftAt`、`lastSeenAt`、`reconnectUntil`；房主显式离开时优先按加入顺序提升其他活跃成员，无继任则关闭并返回 `closedReason=EMPTY`。断线成员在 `reconnectSeconds` 内保留座位/房主身份；计时到期由 `expireDisconnected` 移除后提升下一成员或关闭房间。每个房间最多一个活跃 WS/用户；新连接用 close code 4001 替换旧连接。
- **一次性 WS 票据**：`POST /api/v1/ws-ticket` 校验成员、gameId、releaseId 与 active release 后签发 32 字节随机票据，默认 30s TTL，只存摘要；首帧认证在事务中原子消费。旧/已用/过期/非成员/错误 origin 票据均拒绝。
- **WebSocket 网关**：`RealtimeService` 在 Core HTTP server 的 upgrade 路径挂载 `/api/v1/ws`（Docker/Caddy 同一 28600 端口自动升级）。首帧必须是 `gp.v1/auth` 的 `ticket`；认证成功后发送 `room.state`。客户端 `gp.v1/relay` 帧只能提交 `type` 和 `payload`；服务器重写 `senderId/senderName/seq/sentAt` 并广播 `room.message`，再发 `relay.ack`；错误发 `relay.error`。`seq` 在进程内按房间递增、跨重连延续；消息不落库、不重放。实现速率滑动窗口、单条消息字节上限、Origin/协议/JSON 校验、ping/pong 失活连接回收和启动时关闭遗留开放房间。
- **SDK**：`packages/sdk` 新增 `rooms.create/join/leave/onState` 与 `realtime.send/onMessage`；`RoomInfo` 包含 `connection`（connected/reconnecting/closed），`RoomMessage` 含服务器字段。`create/join` 后自动换取 WS 票据并认证；连接在重连窗口内以新票据自动重连并重新获取 `room.state`，`room.closed(reason=RELEASE_CHANGED)`、用户离开、被替换或认证终态错误后停止重连。`realtime.send` 以 `relay.ack`/`relay.error` 兑现 Promise；消息 payload 必须可序列化为 JSON，不在客户端伪造 senderId/seq。
- **门户**：详情页显示「联机」和每房人数/重连窗口；版本面板说明版本锁定，仅 active 版本可启动，隐藏固定按钮及历史版本启动按钮。`Versions` 轮询仍显示历史版本下载；没有新增管理员房间界面。运行时 CSP `connect-src` 在 `'self'` 之外只增加当前游戏 host 的 `ws://`/`wss://`。
- **示例**：新增 `examples/signal-duel`（HTML5 relay，双人井字棋）。游戏内创建双人房间、复制/输入邀请码、显示成员在线与重连窗口；房主是棋盘状态唯一权威，用 `sync` 广播、客方用 `move` 请求，断线重连后由客方 `request-sync`/房主重发对齐；版本更新关闭房间后回到大厅并提示重新启动。`scripts/build-example.ps1` 现在生成三个 ZIP：`signal-puzzle`、`cocos-signal`、`signal-duel`。
- **配置**：`.env.example` 与 Compose 传递 `ROOM_INVITE_TTL_SECONDS=86400`、`ROOM_JOIN_ATTEMPTS_PER_MINUTE=10`、`WS_TICKET_TTL_SECONDS=30`、`WS_AUTH_TIMEOUT_SECONDS=5`、`WS_HEARTBEAT_SECONDS=30`。`ROOM_*`/`WS_*` 秒数在代码内有最小值约束；现有 `.env` 不加大这些键也可使用默认值。

## 2. 数据模型

迁移 `apps/core/prisma/migrations/20261227000000_relay_rooms` 新增 4 张表（不改 M1–M3 旧表）：

- `rooms`：game_id/release_id/owner_id/state、max_players、reconnect_seconds、max_message_bytes、messages_per_second、stage、created_at、closed_at、closed_reason；
- `room_invites`：code_hash UNIQUE、expires_at、created_at；
- `room_members`：复合主键 (room_id,user_id)、role、joined_at、left_at、last_seen_at、reconnect_until；
- `realtime_tickets`：ticket_hash UNIQUE、room_id、sdk_session_id、expires_at、consumed_at、created_at。

`rooms` 绑定 game/release/owner；邀请码与票据只存摘要。成员历史行保留 `left_at`，不删除。在线连接、消息序号和速率窗口当前在单 Core 内存中；Core 启动会关闭遗留开放房间（原因 `SERVER_RESTART`），Redis 尚未承担 M4 房间瞬时态/连接协调。

## 3. 验证

```powershell
pnpm check
./scripts/build-example.ps1
node scripts/m1-smoke.mjs
node scripts/m2-smoke.mjs
node scripts/m3-smoke.mjs
node scripts/m4-smoke.mjs
docker compose up -d --build
```

- `pnpm check`：lint、Prisma generate、全工作区 typecheck、契约 26+5 项、Core 19 项（含 M4 roomSettings/capability/邀请码/origin）、SDK 9 项（含 M4 WS 票据、ack、重连、room.closed、替换连接）、Cocos adapter 4 项及生产构建全部通过。
- `scripts/m4-smoke.mjs`（隔离随机 PostgreSQL schema、临时热目录、28606 端口、临时改写为短重连/4 条每秒/512B 的 relay ZIP）：验证唯一 active 版本与 pin 拒绝、邀请码错误/大小写归一化/限流、满员、跨房间拒绝、Origin 校验；验证 WS 票据错误/已用/错误 origin 拒绝、双成员在线、服务器重写 senderId/seq/sentAt、消息超限/限速、跨房间不可见；验证强制断线重连延长 seq、重连超时/房主继任、旧 WS 票据/旧启动票据/旧 SDK 令牌失效、升版关闭房间、显式房主离开后晋升与最后离开关闭。通过。
- **真实浏览器 E2E（未入库临时脚本 `.data/m4-browser-e2e.mjs`）**：临时 HTTP+WebSocket 代理与构建后 Web，两个独立 Chrome 无头配置（390×844、独立账号/会话）经门户进入 `signal-duel`；验证详情版本锁定/无固定按钮、创建/复制邀请码、另一浏览器加入、双方在线、交替落子 X/O 与 X 三连获胜、两页面状态一致，随后发布 1.0.1 验证两页面旧房间收到更新提示回到大厅。`.data/m4-browser-duel.png` 与 `m4-browser-updated.png` 为本次临时截图（Git 忽略）。通过。
- **Windows Docker / 单端口**：`docker compose up -d --build` 成功，`20261227000000_relay_rooms` 已在现有 public schema 应用；`core` 健康，`web` 仍只发布 `0.0.0.0:28600->28600`（28601 无监听），`caddy validate` 返回 `Valid configuration`，`health/ready` 200（postgres/redis ok），经 Caddy 对一个无效票据发起 `/api/v1/ws` 收到 `auth.error INVALID_WS_TICKET`（确认 WebSocket upgrade 经单端口网关可达）。保留现有 PostgreSQL/game-data 数据卷。
- 回归：M1、M2、M3 的隔离 schema 冒烟在加入 M4 迁移与网关后再次通过。

## 4. 已知边界与后续

- 未在物理手机/平板上验证触控和网络切换，未在真实 Mac/ARM64/NAS/TLS/局域网 DNS（含 nip.io）环境验证 M4；局域网 HTTP 仍只适合可信家庭网络。
- M4 仅实现 `relay` 的平台房间与低级转发；`dedicated` 的容器/独立数据库/游戏服务端、`room.provider=game` 留到 M5。没有游戏权威服务器验证、持久化世界状态、房间列表/匹配、好友邀请、消息历史/回放或离线补偿。
- 房间在线态与转发在单 Core 进程内存，不能横向扩展；多 Core 前需用 Redis/数据库协调连接、消息序号、速率与重连定时器。服务重启会关闭遗留开放房间，客户端需重新创建/加入；这与不承诺恢复玩法状态一致。
- `room_members` 和 `play_sessions` 的历史会保留；未提供房间管理页面或清理任务。`stage` 仅作为创建房间时的可选字符串保存，SDK 当前没有单独更新 stage 的接口；邀请码到期后当前没有“刷新/旋转邀请码”接口，需重新创建房间。
- 消息序列只保证单进程内单调递增，不保证强时序/强一致帧同步；游戏需在重连后自行同步权威状态（示例用 `sync`/`request-sync`）。现有 `signal-duel` 是演示，不是生产级同步引擎。
