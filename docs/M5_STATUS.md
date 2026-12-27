# M5 独立游戏服务实施记录

状态：M5 首期的 dedicated 发布、受限容器运行、独立 PostgreSQL/卷、健康门禁、维护期与失败回退已在 **Windows Docker Desktop（linux/amd64）** 实现并验证（2026-12-26）。真实 Mac/ARM64 双架构运行、真实 NAS、正式 TLS/生产部署仍待 M6；本文件不把 amd64 本机验证等同于 ARM64 验证。

## 1. 已实现

- **独立部署控制器**：新增 `apps/deploy-controller`，Compose 服务 `deploy-controller` 是唯一挂载 Docker socket 的应用容器。控制面 `:3101` 使用独立 `DEPLOY_CONTROLLER_TOKEN`；边缘 `:3100` 只由 Caddy 注入的 `DEPLOY_EDGE_TOKEN` 访问。`SELF_CONTAINER` 固定为 `gameplatform-deploy-controller`。控制端口只在宿主 `127.0.0.1:3101` 供本机冒烟/运维，不在 LAN 发布；边缘端口不发布。
- **Dockerfile 构建**：`POST /internal/build` 接收 Core 从 `server/` context 生成的 tar，`dockerode` 用 BuildKit 构建 `gp-game-<id>:<releaseId>` 镜像并校验镜像 Os/Architecture 与 daemon 一致。控制面/边缘的随机令牌不同且至少 24 字符；未知字段和不安全请求直接被校验拒绝。
- **受限容器**：控制器按固定模板创建游戏容器，`User=1000:1000`、只读根文件系统、`CapDrop=ALL`、`no-new-privileges`、`Privileged=false`、`PublishAllPorts=false`、无 PortBindings、无宿主 bind/设备/宿主网络/PID/IPC、`PidsLimit=128`、按 manifest 设置 CPU/内存、日志轮转 5 MiB×2。只加入 `gpnet-<gameId>` 内部网络（`Internal=true`）；每容器只挂载声明到 `/app/...` 的命名卷与 32 MiB `/tmp` tmpfs。
- **独立数据**：`server.database.type=postgres` 时，为每游戏创建 `gpdb-<gameId>`（`postgres:17-alpine`）容器、`gpvol-<gameId>-db` 命名卷、随机独立密码与 `postgresql://game:…@gpdb-<gameId>:5432/game` 仅注入该游戏容器；不发布端口、不注入 Core DB 凭据。声明的卷 `gpvol-<gameId>-<volumeId>` 跨 release 持久化，升级/失败回退不删除 DB 容器或卷。`signal-station` 示例演示了 PostgreSQL 计数与 `/app/data/boot-count.json` 的卷启动计数。
- **健康/发布状态**：dedicated 先构建镜像（此时旧版本继续服务），再创建 `releases`（active=false）与 `deployments`（deploying）记录，并进入每游戏维护期。控制器停止旧容器、启动候选、轮询 `healthPath`，要求 HTTP 200 JSON 同时满足 `status=ok`、`release=version`、`protocolVersion=manifest.server.protocolVersion`。成功后在同一事务中标记旧 deployment `superseded`、新 deployment `active`、切 release `active`、清除维护；随后移除旧容器。核心 `Game.maintenance` 在维护期阻断新 launch，旧 SDK 会话/令牌在进入维护时终止；历史/失败候选不对外路由。
- **失败回退**：候选健康失败时控制器停止并移除候选，重启旧容器并验证旧 `release`/`protocolVersion` 的健康，再恢复旧路由，返回 `previousServing=true`；Core 将新 deployment 标记 `failed`、清除维护，旧 active release 继续服务。旧服务也无法恢复时删除路由、保持维护，Core 标记 `recovery_required`。控制器状态（当前路由、每游戏生成密码）保存在 `controller-data:/data/routes.json`；启动时加载并重新连接已有游戏网络。
- **同源 `/game-api` 边缘**：Caddy `handle_path /game-api/*` 以边缘令牌转发到控制器 `:3100`，去掉 `/game-api` 前缀后转发到当前活跃容器；支持 HTTP 与 WebSocket upgrade。边缘覆盖并注入可信 `X-GP-Game-Id`、`X-GP-Release`、`X-GP-Protocol-Version`，不信任客户端伪造值。客户端可发送 `X-GP-Client-Release`：与 active release 不符时返回 409 `RELEASE_CHANGED`。旧 release 的运行时静态文件对 relay/dedicated 返回 404，旧 SDK 令牌被撤销。
- **Core 编排**：`GameService` 接受 `mode=dedicated`（首期只接受 `server.source.type=build`；dedicated 不可声明平台 `rooms`/`realtime` 能力，room provider 不能为 platform）；`DeploymentService` 负责打包 `server/` context、调用控制器、保存 deployment 工厂信息；`StorageService.protectedIds` 将部署中的 release 纳入保护。`GameService.launch` 对维护期返回 409 `GAME_MAINTENANCE`，对非 active 的 relay/dedicated 返回 409 `VERSION_LOCKED`，并要求 dedicated 有 active deployment。`PlatformContext.server` 对 dedicated 提供 `{path:'/game-api', protocolVersion}`。
- **门户**：显示「独立服务」模式、服务协议、维护提示；版本面板对 relay/dedicated 隐藏固定按钮并禁止启动历史版本，显示 deployment 状态（运行中/部署失败/已被替换/需要恢复/部署中）及错误。`Versions` 的维护期按钮禁用，服务切换后轮询显示新版本。
- **示例**：新增 `examples/signal-station`。`server/` 是真实 Node 服务（`pg` 连接独立 PostgreSQL、`/healthz` 返回 release/protocol、`GET /state`、`POST /increment`）；`client/` 通过 SDK 获取 `context.server.path` 调用 `/game-api`、带 release 头、每 3 秒刷新、解锁 `first-signal` 成就。`scripts/build-example.ps1` 现在打包四个示例（含 `server/` 目录）。
- **Dockerfile 缓存优化**：先复制根/各工作区 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml` 并 `pnpm install --frozen-lockfile`，再 `COPY . .` 和构建，源码变更不再使依赖安装层失效。
- **数据**：迁移 `20261227010000_dedicated_services` 新增 `games.maintenance`、`games.maintenance_reason`，`deployments`（id、game_id、release_id UNIQUE、status、image_tag、image_digest、container_name、container_id、upstream_host、upstream_port、protocol_version、health_at、last_error、created_at、updated_at、activated_at、stopped_at）及局部唯一索引：同一 game 只能有一个 `status=active` 的 deployment。
- **配置**：`.env.example`/Compose 新增 `DEPLOY_CONTROLLER_TOKEN`、`DEPLOY_EDGE_TOKEN`（本机 `.env` 已生成两个不同的 64 字符随机值）、`DEPLOY_HEALTH_TIMEOUT_SECONDS=30`、`DEPLOY_BUILD_TIMEOUT_SECONDS=900`、`DEPLOY_TIMEOUT_SECONDS=300`；Compose 的 `web`/`core` 共享部署相关内网地址和环境。

## 2. 验证

```powershell
pnpm check
./scripts/build-example.ps1
node scripts/m1-smoke.mjs
node scripts/m2-smoke.mjs
node scripts/m3-smoke.mjs
node scripts/m4-smoke.mjs
node scripts/m5-smoke.mjs
docker compose up -d --build
```

- `pnpm check`：lint、Prisma generate、typecheck、契约 27+6 项、Core 21 项（含 M5 tar context 与安全白名单）、SDK 9 项、Cocos 4 项、控制器 2 项及生产构建通过。
- `node scripts/m5-smoke.mjs`：随机隔离 schema，启动本机 Core 与运行中的真实部署控制器/Docker。验证：专用 manifest 发布返回 201；`versions` 中 deployment active、镜像摘要非空；经 Caddy `/game-api/state`、`/increment` 得到 PostgreSQL 计数；旧 `X-GP-Client-Release` 返回 409；inspect 验证游戏容器 `User=1000:1000`、只读根、drop ALL、no-new-privileges、Privileged=false、无端口/宿主 bind、PidsLimit/Memory/NanoCpus、仅游戏内部网络；数据库容器/命名卷独立且未发布端口；内部网络 `Internal=true` 且只有游戏/DB/控制器；控制器控制面需令牌；维护期 launch 返回 409 `GAME_MAINTENANCE`；坏 v1.0.1（healthPath 错误）失败后恢复 v1.0.0，计数保持 2，候选被清理，deployment 记 `failed`；good v1.0.2 成功升级后计数仍为 2 且持久卷启动次数增加，旧 client release 409，旧静态 release 404，旧 SDK 令牌 401，旧版本 launch 409 `VERSION_LOCKED`，DB 容器与命名卷未重建。通过。
- **WebSocket/升级边缘**：`/game-api` 的 HTTP 流与同源版本头已验证；WebSocket upgrade 代理实现但本次 M5 示例/冒烟未覆盖。
- **真实浏览器 E2E（临时 `.data/m5-browser-e2e.mjs`，未入库）**：390×844 Chrome 无头，经门户打开 `signal-station`，详情显示「独立服务」、版本锁定、服务协议；点击后 `/game-api` 读取计数 0、点击 +1 写入 PostgreSQL 并解锁成就；发布 1.0.2 后旧页面轮询收到「游戏已更新」并禁用操作；重新从门户打开新版本显示计数仍为 1。通过；截图 `.data/m5-browser-station.png`（Git 忽略）。
- **Docker 实机检查**：`docker compose up -d --build` 在 Windows Docker Desktop（daemon 29.8.0, amd64）成功；public schema 应用 `20261227010000_dedicated_services`；`deploy-controller` 健康且 `127.0.0.1:3101/internal/routes` 需令牌（无令牌 401）；Caddy 正常加载含 `/game-api` 路由的配置；控制端口只在 `127.0.0.1:3101`，`web` 仍只发布 `0.0.0.0:28600`；测试创建的随机 `gp-*` 容器/网络/卷/镜像按要求清理。
- 回归：M1、M2、M3、M4 的隔离 schema 冒烟在本轮 M5 改动后全部再次通过；`pnpm check` 的 lint/typecheck/单测/构建也全部通过。

## 3. 已知边界与后续

- **来源**：M5 首期只接受 `source.type=build` 的 Dockerfile；`image-archive`/`registry` 仅 schema 预留，Core 会拒绝。未做 Docker Buildx 双架构镜像导出；当前按 daemon 原生架构构建并校验。Mac/ARM64 实际运行尚未验证。
- **数据生命周期**：升级前不自动执行备份/迁移钩子；`server.migration.strategy` 已解析/传输但当前不调用游戏钩子；示例服务在启动时 `CREATE TABLE IF NOT EXISTS` 自行幂等初始化。失败回退保留 DB/命名卷但不会自动恢复已被新版本改坏的数据；没有管理员恢复/备份操作页。
- **恢复与监控**：`recovery_required` 是保持维护的状态，当前没有管理后台的“重试/回退/删除服务”按钮；控制器重启会重载持久化路由并尝试重连网络，但如果容器在部署中途崩溃/状态文件丢失，没有完整对账器。未实现持续健康 watchdog；健康检查仅在发布切换时执行。
- **访问凭据**：`/game-api` 目前是受控边界的同源转发 + `X-GP-*` 头 + 客户端 release 校验，尚未实现游戏服务端通过私有作用域凭据校验玩家 SDK 票据/身份的安全关键 API；dedicated 平台 `rooms`/`realtime` 能力在本期不启用。游戏进行业务操作时不能相信客户端自报的 userId，后续需补此层。
- **数据库**：`database.optional` 字段保留但当前若声明 postgres 就要求 DB 健康；同一平台数据库不暴露给游戏。数据库以独立容器运行，镜像固定为 `postgres:17-alpine`（未固定 digest，M6 生产需锁定镜像 digest/镜像来源）。
- **运维**：游戏与 DB 容器未发布宿主端口；日志由 Docker json-file 5MiB×2 轮转，控制器没有专门日志查看/启停/删除 API；删除仍依赖 Docker 管理工具，未做平台管理员二次确认 UI。`deploy-controller` 自身需要 Docker socket，属于高权限组件，当前 Compose 只把它放在内网并仅对宿主 loopback 暴露控制端口，不向 LAN/公网发布。
- **安全边界**：管理员上传的 Dockerfile 在 Docker BuildKit 中构建；构建上下文不含平台凭据，游戏容器运行时不注入 Core 密钥。恶意管理员仍拥有发布权；未执行任意 Compose（随包 Compose 被忽略）。未在真实 Mac/NAS/TLS/双架构环境验证 M5。
