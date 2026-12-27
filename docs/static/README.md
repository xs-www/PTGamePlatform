# GamePlatform — 静态代码文档

> 个人游戏作品展馆：游戏库与不可变发行、NAS 冷存储、M3 SDK/不透明存档备份/游玩时长与成就、M4 relay 房间与消息转发、M5 受控 dedicated 独立服务。

## 项目入口

| 入口 | 文件 | 说明 |
| --- | --- | --- |
| Core 启动 | [apps/core/src/main.ts](../../apps/core/src/main.ts) | 加载根 `.env`，`/api/v1` 前缀，注册全局异常过滤器，监听 `CORE_PORT`。 |
| 数据契约 | [apps/core/prisma/schema.prisma](../../apps/core/prisma/schema.prisma) | M1–M5 表结构；M4 在 `20261227000000_relay_rooms`，M5 在 `20261227010000_dedicated_services`。 |
| 门户 | [apps/web/src/main.tsx](../../apps/web/src/main.tsx) | 登录/游戏库/详情/版本/素材/存储、M3 活动面板、M4 联机与 M5 独立服务/维护状态。 |
| 受控控制器 | [apps/deploy-controller/src/main.ts](../../apps/deploy-controller/src/main.ts) | 唯一直连 Docker socket 的进程：构建、受限容器/独立 DB/卷、健康门禁、回退与 `/game-api` 边缘。 |
| 播放壳 | [apps/web/src/player.tsx](../../apps/web/src/player.tsx) | iframe 握手、启动票据回传、心跳与结束。 |
| 浏览器 SDK | [packages/sdk/src/index.ts](../../packages/sdk/src/index.ts) | ESM SDK；Core 的 `/api/v1/sdk/browser.js` 提供同一构建产物。 |
| Cocos adapter | [packages/cocos-adapter/src/index.ts](../../packages/cocos-adapter/src/index.ts) | `sys.localStorage` 封装备份 adapter。 |
| 示例 | [examples/signal-puzzle](../../examples/signal-puzzle/manifest.json)、[examples/cocos-signal](../../examples/cocos-signal/manifest.json)、[examples/signal-duel](../../examples/signal-duel/manifest.json)、[examples/signal-station](../../examples/signal-station/manifest.json) | M3 HTML5/Cocos 单机、M4 relay 井字棋、M5 dedicated 常驻服务示例。 |
| 验收 | [docs/M3_STATUS.md](../../docs/M3_STATUS.md)、[docs/M4_STATUS.md](../../docs/M4_STATUS.md)、[docs/M5_STATUS.md](../../docs/M5_STATUS.md) | 测试命令、Docker/浏览器验证与未完成边界。 |

## 主要数据流

```text
管理员 ZIP → preflightRelease → GameService.install → StorageService.prepare/record（事务）
           → Game 新 active Release + 成就定义同步 → StorageBundle 归档队列

玩家点击游玩 → GameService.launch → PlaySession + 一次性 LaunchTicket
             → Player(iframe, gp_nonce + gp_host) ⇄ SDK gp.sdk.ready / gp.host.launch
             → POST /launch/exchange → SdkSession(token 只存内存) + PlatformContext
             → SDK backup/achievements ⇄ Core（Bearer 令牌）→ PostgreSQL + SHA-256 Blob
             → 门户 cookie 心跳 → 区间并集 → PlaytimeInterval + PlaytimeDaily

联机：GameService.launch（relay active）→ SdkSession → POST /rooms 或 /rooms/join
     → Room/RoomInvite/RoomMember → POST /ws-ticket（一次性摘要）→ WS 首帧 auth
     → RealtimeService 复验成员/版本 → 广播 room.message（server 填 senderId/seq）
     → 发布新版本：事务关闭房间/结束会话/撤销令牌 → room.closed(RELEASE_CHANGED)

独立服务：Admin ZIP(server/) → GameService 构建 tar → deploy-controller Dockerfile build
          → 内部网络/命名卷/独立 PostgreSQL/受限容器 → health(status/release/protocol)
          → 成功：维护解除 + active release/deployment 切换；失败：重启旧容器或 recovery_required
          → 浏览器同源 /game-api/* → Caddy → 控制器边缘 → 活跃容器
```

## M3 不变量

- **启动票据**：60s TTL（可配），只存 SHA-256；绑定 PlaySession 与目的 game origin，`POST /launch/exchange` 校验 `Origin`，`consumedAt` 保证只能兑换一次。票据只在 `gp.host.launch` 消息中发送，不进入 iframe URL。
- **消息来源**：播放壳只接受 `iframe.contentWindow`、game origin、`gp.v1`、nonce 匹配的 `gp.sdk.ready`；SDK 只接受 `window.parent`、预期门户 origin、同 nonce 的消息。
- **会话令牌**：SDK 闭包内保存，仅通过 `Authorization: Bearer` 发往同源 `/api/v1` 游戏代理；不回显到日志、URL 或持久存储。服务端存哈希，滑动续期 15 分钟（可配）；结束/过期/撤销后返回 401。
- **时长**：只有前后台状态都为前台才落 `PlaytimeInterval`；每次最多补记一个心跳周期；`mergeWindows` 对同用户同游戏取并集，多会话重叠不累加；`PlaytimeDaily` 以 UTC 日期分组。
- **成就**：发行时按 `(gameId, stableId)` upsert，缺失的旧成就转为 retired 而不删既有解锁；解锁由唯一主键幂等，并校验当前发行 manifest。
- **备份**：仅当前玩家人工/游戏触发的原始字节（默认上限 100 MiB）；`POST /backups` 发短期 uploadToken，上传成功清 hash 使 token 失效；Blob 按 SHA-256 去重并复用 M2 StorageBundle（kind=backup）归档/恢复。冷备份下载返回 409 `BACKUP_UNAVAILABLE` 并排队恢复。
- **运行时隔离**：Docker 网关固定发布 `0.0.0.0:28600` 单端口，门户和所有游戏共用端口；游戏通过 `<id>.<GAME_DOMAIN_SUFFIX>:28600` 的独立子域隔离 origin。运行文件按受检 Host 的 game origin 提供，门户 Host 不能读取 runtime；CSP `frame-ancestors` 只允许 `PORTAL_ORIGINS`。仅 `engine=cocos` 的发行额外放开 `'unsafe-eval'` 以运行 SystemJS；HTML5 不放开。

## M4 不变量

- **relay 版本锁定**：`relay` 必须是 active release、声明 `rooms`+`realtime`+`sdkVersion`，`room.provider` 仅 platform；不可固定或启动历史版本。已有发行后模式不可变更；发布新版本时事务内关闭旧房间、结束旧游玩会话并撤销 SDK 令牌，通知 `room.closed(reason=RELEASE_CHANGED)`，旧启动/WS 票据在 exchange/首帧认证时被拒绝。
- **房间与邀请码**：房间绑定 game+release，快照 maxPlayers/reconnectSeconds/maxMessageBytes/messagesPerSecond；12 位 Base32 邀请码（60-bit）只存 SHA-256，明文只在本进程供授权成员读取；错误尝试按用户 60 秒窗口限流；成员离开/超时后由最早加入的活跃成员继任或关闭。
- **实时连接**：WS 票据一次使用（默认 30s），首帧 `gp.v1/auth` 且 Origin 必须是该游戏 origin；服务器重写 `senderId/senderName/seq/sentAt`，不信任客户端身份字段。消息不落库、不重放，`seq` 在进程内跨重连递增；每个成员每房间只保留一条连接（新连接 4001 替换旧连接）。重连窗口内断线成员保留座位，窗口到期后离开。
- **单 Core 边界**：在线连接、序号与速率窗口在进程内存；Core 启动会关闭遗留开放房间并让成员离开；目前不使用 Redis 协调多 Core，也不持久化消息。断线重连后由游戏通过 `sync`/`request-sync` 等自有消息重新同步。

## M5 不变量

- **受控发布**：Core 只把 `server/` context 打成 tar 交给受令牌保护的 `deploy-controller`；控制器按固定模板创建镜像、容器、网络与卷，拒绝额外的 Docker/Compose 参数。`source.type` 首期只接受 `build`。
- **容器最小权限**：游戏容器 `User=1000:1000`、只读根文件系统、`CapDrop=ALL`、`no-new-privileges`、无特权/宿主网络/PID/IPC/设备/端口发布/宿主 bind；CPU/内存/PID 受限，只连该游戏 `Internal=true` 网络。
- **独立数据**：每游戏 `postgres:17-alpine` 容器+专属命名卷，不发布端口、不注入核心数据库凭据；声明的 `/app/...` 卷跨 release 重用。发布/回退不清空数据卷或 DB 容器。
- **健康与切换**：`healthPath` 必须返回 `status=ok`、`release` 与 `protocolVersion` 匹配；构建完成前旧版继续服务。进入维护期后禁止新 launch、旧会话/令牌撤销；健康成功才在一个事务中切 active/release 路由；失败优先重启旧容器并验证，恢复失败保持维护并 `recovery_required`。
- **同源访问**：Caddy 将 `/game-api/*` 经边缘令牌代理到活跃容器并去掉前缀；覆盖 `X-GP-Game-Id/Release/Protocol-Version`。客户端带 `X-GP-Client-Release` 时，旧 release 页面得到 409 `RELEASE_CHANGED`；旧静态 release 对联网/独立服务返回 404。

## 配置与运行

- `.env` 关键项：`DATABASE_URL`、`PORTAL_ORIGINS`、`GAME_PORT`、`GAME_DOMAIN_SUFFIX`、`GAME_SCHEME`、`NAS_ID`、`NAS_ROOT`、`STORAGE_POLL_MS`。Docker 固定 `0.0.0.0:28600` 单端口（Compose 中 `GAME_PORT` 固定 28600）；局域网/手机访问需让 `<id>.<GAME_DOMAIN_SUFFIX>` 解析到 Mac，并把门户 origin 加入 `PORTAL_ORIGINS`；当前只适合可信局域网 HTTP 测试。
- M3 配置：`PLAY_HEARTBEAT_SECONDS`（30）、`SDK_SESSION_TTL_SECONDS`（900）、`LAUNCH_TICKET_TTL_SECONDS`（60）、`BACKUP_UPLOAD_TTL_SECONDS`（300）、`BACKUP_MAX_BYTES`（104857600）。
- M4 配置：`ROOM_INVITE_TTL_SECONDS`（86400）、`ROOM_JOIN_ATTEMPTS_PER_MINUTE`（10）、`WS_TICKET_TTL_SECONDS`（30）、`WS_AUTH_TIMEOUT_SECONDS`（5）、`WS_HEARTBEAT_SECONDS`（30）；manifest `room` 快照 `maxPlayers`/`reconnectSeconds`/`maxMessageBytes`/`messagesPerSecond`。
- M5 配置：两个不同的随机 `DEPLOY_CONTROLLER_TOKEN`/`DEPLOY_EDGE_TOKEN`；`DEPLOY_HEALTH_TIMEOUT_SECONDS`（30）、`DEPLOY_BUILD_TIMEOUT_SECONDS`（900）、`DEPLOY_TIMEOUT_SECONDS`（300）。`deploy-controller` 仅在其自身容器挂载 Docker socket，并只把控制端口发布到 `127.0.0.1:3101`。
- `pnpm check` 执行 lint、typecheck、离线/契约/Core/SDK/adapter 测试与生产构建；`pnpm build` 生成 `packages/sdk/dist`、`packages/cocos-adapter/dist` 供 Core 的 `/api/v1/sdk/*.js` 读取。
- 冒烟：`./scripts/build-example.ps1` 生成四个示例 ZIP；`node scripts/m1-smoke.mjs`、`m2-smoke.mjs`、`m3-smoke.mjs`、`m4-smoke.mjs` 使用隔离 schema；`m5-smoke.mjs` 使用隔离 schema + 运行中的控制器/Docker 并清理随机测试游戏资源。
- Cocos 源码重新导出：`./scripts/build-cocos-example.ps1`（需要 Cocos Creator 3.8.8，路径由 `COCOS_CREATOR_EXE` 或 `-CreatorExe` 提供）。

## 阅读顺序

1. [Core 模块](apps/core/src/README.md) → 路由/服务/存储；2. [Web 模块](apps/web/src/README.md) 与播放壳；
3. [SDK](packages/sdk/src/README.md)、[Cocos adapter](packages/cocos-adapter/src/README.md)；4. [契约预检](packages/contracts/src/README.md)；
5. [示例](examples/README.md)、[脚本](scripts/README.md)；6. 业务与验收规范见根 [README](../../README.md)、[M3_STATUS](../../docs/M3_STATUS.md)、[M4_STATUS](../../docs/M4_STATUS.md) 和 [M5_STATUS](../../docs/M5_STATUS.md)。

## 模块索引

| 模块 | 内容 |
| --- | --- |
| [`apps/core/src`](apps/core/src/README.md) | NestJS Core：账号、发行、运行时、存储、M3 SDK/活动/备份、M4 房间/WS，以及 M5 dedicated 发布编排。 |
| [`apps/core/prisma`](apps/core/prisma/README.md) | PostgreSQL 数据契约与版本化迁移（M3 新增 9 张表；M4 新增 4 张房间/票据表；M5 新增 deployments 与 games 维护列）。 |
| [`apps/web/src`](apps/web/src/README.md) | React 门户：游戏库、版本/存储/素材管理，以及 M3 播放壳/活动/备份和 M4 联机版本锁定界面。 |
| [`apps/deploy-controller/src`](apps/deploy-controller/src/README.md) | M5 受控部署控制器：Dockerfile 构建、白名单容器/网络/独立 DB/卷、健康门禁、回退与 /game-api 边缘。 |
| [`packages/contracts/src`](packages/contracts/src/README.md) | 发行包与共享数据的纯预检契约：路径安全、ZIP 条目清单与 Manifest Schema 校验。 |
| [`packages/sdk/src`](packages/sdk/src/README.md) | 浏览器/ESM 游戏 SDK：跨源握手、内存令牌、备份 adapter、成就、素材 URL 与 M4 房间/实时转发。 |
| [`packages/cocos-adapter/src`](packages/cocos-adapter/src/README.md) | Cocos Web Storage 备份适配器：导出/恢复声明的 localStorage 键，不解析游戏玩法。 |
| [`scripts`](scripts/README.md) | 示例包构建与 M1–M5 HTTP/WS/Docker 端到端冒烟脚本。 |
| [`examples`](examples/README.md) | 接入 M3 SDK 的 HTML5/Cocos 样例、M4 relay 双人井字棋与 M5 dedicated 独立服务示例。 |
| [`tools`](tools/README.md) | 静态函数文档通用生成器与 GamePlatform 项目配置。 |

## 其他文件

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `.env.example` | M1–M5 环境变量样例与默认值（不含真实密钥）。 | 本页 |
| `AGENTS.md` | macOS 部署 agent 手册：环境、密钥配置、Mac 原生构建、验收与排错边界。 | 本页 |
| `Dockerfile` | Core/迁移/Web/部署控制器多阶段镜像构建；构建依赖层与源码层分离。 | 本页 |
| `README.md` | 根 README：项目入口、M1–M5 快速开始与设计文档索引。 | 本页 |
| `apps/core/test/m1.test.ts` | Core 离线单测：ZIP 安全、密码、存储完整性、时长合并及 M4 房间参数/邀请码。 | 本页 |
| `apps/core/test/m2.test.ts` | Core 离线单测：ZIP 安全、密码、存储完整性、时长合并及 M4 房间参数/邀请码。 | 本页 |
| `apps/core/test/m3.test.ts` | Core 离线单测：ZIP 安全、密码、存储完整性、时长合并及 M4 房间参数/邀请码。 | 本页 |
| `apps/core/test/m4.test.ts` | Core 离线单测：ZIP 安全、密码、存储完整性、时长合并及 M4 房间参数/邀请码。 | 本页 |
| `apps/core/test/m5.test.ts` | Core 离线单测：ZIP 安全、密码、存储完整性、时长合并及 M4 房间参数/邀请码。 | 本页 |
| `apps/deploy-controller/test/spec.test.ts` | M5 部署控制器白名单/危险 Docker 字段/资源边界单测。 | 本页 |
| `compose.yaml` | 本地开发 Compose 拓扑与 M1–M5 环境变量传递（含 deploy-controller）。 | 本页 |
| `docs/GAME_PACKAGE_SPEC.md` | 发行包 Manifest、能力、配额与发布前验收规范。 | 本页 |
| `docs/GAME_SDK_SPEC.md` | SDK 协议与 REST 契约规范（设计基线）。 | 本页 |
| `docs/M2_STATUS.md` | M2 发布存储、NAS 配置与验收记录。 | 本页 |
| `docs/M3_STATUS.md` | M3 交付内容、配置、验证证据与待验证边界。 | 本页 |
| `docs/M4_STATUS.md` | M4 房间/转发/断线/版本锁定交付、配置、验证证据与未完成边界。 | 本页 |
| `docs/M5_STATUS.md` | M5 dedicated 受控容器、独立 DB/卷、维护回退、验证证据与边界。 | 本页 |
| `docs/ROADMAP.md` | M0–M7 阶段交付与跨阶段测试矩阵。 | 本页 |
| `infra/Caddyfile` | Caddy 门户/运行口路由：游戏 origin 的 /api 反向代理与门户静态资源。 | 本页 |
| `packages/cocos-adapter/test/adapter.test.mjs` | Cocos adapter 单元测试：导出、恢复、回滚与注册。 | 本页 |
| `packages/contracts/test/paths.test.mjs` | 契约测试：路径安全、ZIP 条目、Manifest Schema、relay 能力与示例包。 | 本页 |
| `packages/contracts/test/schema.integration.mjs` | 契约测试：路径安全、ZIP 条目、Manifest Schema、relay 能力与示例包。 | 本页 |
| `packages/sdk/test/realtime.test.mjs` | SDK 单元测试：握手、令牌隔离、备份 adapter、素材解析与 M4 WS 重连。 | 本页 |
| `packages/sdk/test/sdk.test.mjs` | SDK 单元测试：握手、令牌隔离、备份 adapter、素材解析与 M4 WS 重连。 | 本页 |
| `todo.md` | 当前阶段进度、真机/环境验收与后续 M6 清单。 | 本页 |

## 生成信息

- 生成时间：2026-12-27T01:36:58.420Z
- 生成 commit：`290156f`
- 模式：`compact`；规则版本：`3.0`；生成器：`1.0.0`
- 项目配置：`tools/static_docs.config.mjs`
- 更新方式：在源码前 120 行维护 `@static-doc` 注释，或添加 `docs/static_headers/<源码路径>.md` sidecar，然后运行 `node tools/gen_static_docs.mjs`。
- 检查方式：`node tools/gen_static_docs.mjs --check`；提交前必须通过。
- 变更依据：[`manifest.json`](manifest.json) 记录每个源文件的 SHA-256、文档位置与模块。
