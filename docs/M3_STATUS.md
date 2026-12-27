# M3 SDK 与 Cocos 实施记录

状态：代码与离线/HTTP 冒烟/真实浏览器验证已完成（2026-12-26），Windows 本机 Docker 镜像重建、public schema 增量迁移与 Compose 健康/网关检查已通过。真实手机设备、真实 NAS 与 ARM64 端到端复验仍待按下方步骤执行；不把无头 390×844 浏览器验证等同于物理手机验收。

> 后续 M4 已加入 `rooms`/`realtime` 能力与 relay 联机；本文件第 4 节“SDK 只暴露 M3 能力”等表述是 M3 时的历史边界，当前实现见 [M4_STATUS](M4_STATUS.md)。

## 1. 已实现

- **启动握手与令牌**：`POST /games/:id/versions/:version/launch` 校验已发布版本可用后创建 `PlaySession` 和一次性 `LaunchTicket`（默认 60s，绑定 player/game/release/session 与 game origin）。播放壳把 `gp_nonce`、`gp_host` 作为非秘密查询参数放入 iframe，只接受来自该 iframe、该 origin、`gp.v1`、nonce 匹配的 `gp.sdk.ready`，再经 `postMessage` 精确目标 origin 回传票据；SDK `POST /launch/exchange` 校验 `Origin` 后兑换 15 分钟（可配，滑动续期）SDK 会话 token。票据和 token 只以 SHA-256 哈希存 DB；token 只保存在 SDK 闭包，不写 URL、日志或 localStorage。
- **活动**：`POST /play-sessions/:id/heartbeat`、`POST /play-sessions/:id/end` 支持门户 cookie（播放壳）或 SDK Bearer；只有前后台都处于前台才记录区间，单次最多补记一个心跳周期，跨会话取区间并集，按 UTC 日累计到 `PlaytimeDaily`。结束时撤销该会话全部 SDK token。作品详情与作品库显示累计估计时长/最近游玩（未玩过不编造数字）。
- **成就**：发行包 `achievements` 在发布事务中同步 `AchievementDefinition`，新版本移除的定义标记 retired（不删既有解锁）；`POST /achievements/:id/unlock` 验证当前发行定义并幂等写入 `UserAchievement`；`GET /games/:id/achievements` 与 `GET /achievements` 返回当前玩家状态。
- **不透明备份**：`POST /backups` 校验 manifest 声明的备份源并创建 pending 元数据 + 短期 upload token；`PUT /backups/:id/content` 只接受 upload token，限制单次大小（默认 100 MiB），按原始 byte 计算 SHA-256，经由 M2 Blob 去重后写 `StorageBundle(kind=backup)`，之后上传 token 立即失效。`GET /backups?sourceId=`、`GET /backups/:id/content` 只允许令牌所属玩家/游戏；门户有对应的 `/games/:id/backups` 两条 cookie 路由。备份写入与页面下载均不保存游戏能解释的结构；恢复由游戏 adapter 校验并应用。冷备份不可用返回 409 `BACKUP_UNAVAILABLE` 并入 M2 恢复队列。
- **SDK 与 Cocos adapter**：新增 `@gameplatform/sdk`（ESM + 声明，可被浏览器动态加载）和 `@gameplatform/cocos-adapter`。SDK 实现 `ready/getContext/backup.create|list|restore/registerAdapter/achievements.unlock|list/assets.resolve/close`；支持门户通过 `gp.host.backup.restore` 请求游戏适配器恢复并回执。adapter 对声明的 localStorage 键做封套校验、失败回滚与 `onRestored` 重载通知。Core 提供 `/api/v1/sdk/browser.js`、`/api/v1/sdk/cocos.js`（读取构建产物）。
- **门户 UI**：受信播放壳替换为 `apps/web/src/player.tsx`；作品详情新增「我的游玩」累计时长/最近游玩/成就列表与「我的存档备份」列表（下载、在游戏中恢复）。未声明能力时不显示对应入口。活动面板显示「按可见页面与有效心跳估计」；备份在离线/冷存储/恢复中显示状态并禁用恢复按钮。管理员归档队列显示「存档」种类。
- **示例**：`signal-puzzle` 升级为 M3 manifest（SDK 1.0.0、browser/localStorage backup、first-light/perfect-nine 成就），`game.js` 动态接入 `/api/v1/sdk/browser.js`；支持平台备份、网页内恢复与成就。原 `build-example.ps1` 修复了 Windows `Compress-Archive` 反斜杠路径问题，现生成 `dist/signal-puzzle-1.0.0.zip` 和 `dist/cocos-signal-1.0.0.zip`。
- **Cocos 示例**：`examples/cocos-signal/creator` 是 Creator 3.8.8 工程（scenes/main.scene、scripts/Start.ts、settings/v2/packages/project.json 的 750×1624 设计分辨率）。`client/` 是用 Creator CLI 真实导出的 Web Mobile 构建（非手写模拟），实现触控灯阵、本地存档、平台备份/恢复、成就与 Cocos adapter 回调。`scripts/build-cocos-example.ps1` 可重复从共享 SDK/adapter 源码同步 vendor 并调用 Cocos Creator；需要一个本机 Creator 3.8.8 可执行文件路径（`COCOS_CREATOR_EXE` 或 `-CreatorExe`，本机验证用 `.data/cocos-creator/CocosCreator.exe`，该安装包不纳入仓库）。
- **运行时安全**：Docker 网关固定发布 `0.0.0.0:28600` 单端口；同一 Caddy `:28600` 把 `/api/*` 反代到 Core 并服务门户静态。门户是 `http://<portal-host>:28600`，游戏是 `http://<game-id>.<GAME_DOMAIN_SUFFIX>:28600`（共用端口、按子域隔离 origin）。运行时 `file()` 校验 Host 等于该发行版本的 runtime origin，门户 Host 不能读取 runtime；CSP 按 `frame-ancestors` 仅允许 `PORTAL_ORIGINS`；仅 `engine=cocos` 发行在 script-src 增加 `'unsafe-eval'` 以允许 SystemJS，HTML5 保持无 eval。CSP 已包含 wasm-unsafe-eval 与 self/blob worker。局域网/手机使用必须同步设置 `GAME_DOMAIN_SUFFIX` 与 `PORTAL_ORIGINS`，当前仅适合可信局域网 HTTP 测试。

## 2. 数据与配置

M3 新表（迁移 `20261226000000_sdk_activity`）：`play_sessions`、`launch_tickets`、`sdk_sessions`、`playtime_intervals`、`playtime_daily`、`achievement_definitions`、`user_achievements`、`backups`、`backup_operations`（共 9 张；另 `storage_bundles` 复用 kind=backup，不增表）。旧 M1/M2 表列不改动；M1/M2 数据可在同一迁移链上升级。

新配置（`.env.example`、Compose 有默认项）：

| 项 | 默认 | 语义 |
| --- | ---: | --- |
| `PLAY_HEARTBEAT_SECONDS` | 30 | 播放壳/SDK 心跳周期，同时是单次补记上限 |
| `SDK_SESSION_TTL_SECONDS` | 900 | SDK token 有效期，访问时滑动续期；最小 60s |
| `LAUNCH_TICKET_TTL_SECONDS` | 60 | 启动票据 TTL；最小 5s |
| `BACKUP_UPLOAD_TTL_SECONDS` | 300 | 创建备份后上传令牌 TTL；最小 30s |
| `BACKUP_MAX_BYTES` | 104857600 | 单次备份字节上限；最小 1 |

首次升级仍需 `pnpm build` 生成 SDK/adapter 产物，再 `docker compose up -d --build`；不要覆盖现有 `.env` 或执行 `down -v`。

## 3. 验证

```powershell
pnpm check
./scripts/build-example.ps1
node scripts/m1-smoke.mjs
node scripts/m2-smoke.mjs
node scripts/m3-smoke.mjs
```

- `pnpm check`：lint、Prisma generate、全工作区 typecheck、路径/契约/Core/SDK/adapter 测试、生产 build 通过。
- `scripts/m1-smoke.mjs` 与 `scripts/m2-smoke.mjs`：在新增迁移的隔离 schema 上回归通过（M1 发布/收藏/运行时/认证，M2 离线发布/重启/NAS/去重/固定/清理）。
- `scripts/m3-smoke.mjs`：独立 schema + 临时热目录 + 端口 28605；上传 HTML5 与 Cocos 两个示例 ZIP。验证 launch→origin 错误拒绝→票据兑换→重放拒绝；成就列表/幂等解锁/未知成就；备份错误源、错误 upload token、原字节上传校验、多次上传拒绝、所有权隔离（另一玩家 404）、门户 cookie 下载、空备份、超限 413、仅 SDK Bearer 下载；重复心跳不增加、长间隔最多补 1 个周期、隐藏暂停、恢复前台、多会话并集不重复；结束时撤销 token、已结束心跳 409/`SESSION_ENDED`。通过。
- **真实浏览器 E2E（临时代理 + 构建后 Web + Chromium 无头，390×844 viewport，DPR=1，隔离 schema/临时目录）**：门户注册/签发后上传两个示例；浏览器点击 Cocos 卡片→开始游戏；观察 `SDK 已连接`；真实 Cocos Web Mobile 画布点击 (0,0)/(1,1)/(1,2) 完成灯阵；DB 成就 2/2 解锁；Cocos 内「保存到平台」上传备份、重置再恢复原状态；返回详情看到 2/2 与备份列表；随后切到 HTML5 示例，DOM 点击同解法、成就、备份、重置，最后点击门户「在游戏中恢复」验证 host→SDK→adapter 恢复并显示「存档已恢复到游戏。」。通过。
- **Cocos 构建**：使用 Creator 3.8.8 Windows 便携包（下载到 `.data`，不提交）执行 `--build "platform=web-mobile;debug=false"`，产物复制到 `examples/cocos-signal/client` 并加入示例 ZIP；`scripts/build-cocos-example.ps1` 可重复执行。Creator CLI 在成功结束时仍可能返回非零/last renderer 子进程残留，脚本以日志中的 `build Task (web-mobile) Finished` 判定成功，并只清理本次新增的 CocosCreator 进程。
- **Windows Docker / 单端口**：`docker compose build core web migrate` 成功（`--frozen-lockfile` 镜像内安装通过）；`docker compose up -d --build` 在现有 public schema 上新增应用 `20261226000000_sdk_activity` 迁移且四个服务/迁移容器状态正常。单端口改造后 `web` 只发布 `0.0.0.0:28600->28600`（旧 28601 不再监听），Core 的 `GAME_PORT=28600`；`caddy validate` 通过，`health/ready` 200，门户和 game Host 的 `/api/v1/sdk/browser.js` 均 200，从本机局域网 IP 访问 `http://192.168.0.20:28600/` 与健康检查也 200。此步骤保留现有 PostgreSQL 与 game-data 数据卷。
- **限制**：未在物理手机/平板上验证触控与安全上下文；未在真实 Mac/NAS/ARM64 上验证 M3。真实 NAS 归档/冷恢复与 ARM64 镜像仍待目标环境验证。Cocos 的手机端结论来自 Creator 3.8.8 Web Mobile 导出 + 390×844 浏览器 viewport，不等同于真机。

## 4. 已知边界与后续

- 当前只支持 singleplayer 的 player 浏览器备份源；dedicated 的 volume/database/world 备份不在 M3 范围，schema 仅预留给后续阶段。没有备份删除/自动清理/管理员固定备份 UI；没有自动截图/推送等。
- SDK 在 M3 只暴露 `ready/getContext/backup/achievements/assets/close`；`rooms`/`realtime` 留给 M4，不进入当前 `PlatformContext.capabilities`。
- 备份上传在 100 MiB 上限内缓冲到内存（与 M2 ZIP 上传同样边界）；后续大型存档可改流式落盘。`StorageBundle(kind=backup)` 可被 M2 归档队列写 NAS；若热副本被清理，下载返回 409 并排队恢复，UI 按钮在 `archived/restoring` 时禁用恢复。
- `ActivityService` 的区间串行队列是单进程内存队列，与 M2 当前“一个 Core 实例独占存储”的约束一致；扩展多 Core 前需换为数据库锁/事务协调。
- 成就/备份/活动没有新增管理员审计页面；备份下载记录 `backup_operations`（restore/downloaded），创建和提交另有对应 record。
- 本机 3.8.8 Creator CLI 成功构建后可能返回非零状态并留下渲染子进程，见上；不要因为退出码忽略已生成的 `index.html`，但以成功日志+文件存在+本脚本为准。
