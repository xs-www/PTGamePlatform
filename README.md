# GamePlatform

M5 独立游戏服务已实现并通过 Windows Docker 的受控构建/容器/独立 DB 冒烟，见 [M5_STATUS](docs/M5_STATUS.md)；M4 relay 联机见 [M4_STATUS](docs/M4_STATUS.md)，M3 SDK/Cocos 见 [M3_STATUS](docs/M3_STATUS.md)，M2 发布存储与版本管理见 [M2_STATUS](docs/M2_STATUS.md)。

面向亲友的个人游戏作品展馆：统一浏览、发布、运行及管理自主开发的 Web 游戏。

当前状态：M1 游戏库 MVP 已通过用户 Windows 实机验收（2026-12-23）；M2 代码与离线检查已完成，等待真实 NAS 实机验收；M3 已验证到 Creator Web 导出 + 真实浏览器；M4 已验证 relay 联机与版本锁定；M5 不可变 Dockerfile 构建、受限常驻容器、独立 DB/卷、健康门禁与失败回退已在 Windows Docker 验证。真实 Mac/NAS/ARM64 与双架构实机验证仍待 M6。

## M3–M5 快速开始

示例、SDK、备份与独立服务能力需要重新构建产物；已有 `.env` 不需要重写，可按需补齐 `.env.example` 的 M3 配置（`PLAY_HEARTBEAT_SECONDS`、`SDK_SESSION_TTL_SECONDS`、`LAUNCH_TICKET_TTL_SECONDS`、`BACKUP_UPLOAD_TTL_SECONDS`、`BACKUP_MAX_BYTES`）、M4 配置（`ROOM_INVITE_TTL_SECONDS`、`ROOM_JOIN_ATTEMPTS_PER_MINUTE`、`WS_TICKET_TTL_SECONDS`、`WS_AUTH_TIMEOUT_SECONDS`、`WS_HEARTBEAT_SECONDS`）与 M5 配置（两个互不相同的随机 `DEPLOY_CONTROLLER_TOKEN`/`DEPLOY_EDGE_TOKEN`，以及健康/构建/部署超时）。局域网共享测试前必须替换 `.env.example` 里的开发令牌默认值。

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

`build-example.ps1` 会生成 `dist/signal-puzzle-1.0.0.zip`（HTML5 单机）、`dist/cocos-signal-1.0.0.zip`（Cocos Web Mobile 导出）、`dist/signal-duel-1.0.0.zip`（M4 relay 联机示例）和 `dist/signal-station-1.0.0.zip`（M5 独立服务示例）。管理员在「发行管理」上传后，详情页可看到 SDK 能力、我的游玩、成就与我的存档备份。联机示例需两个账号（可用两个独立浏览器配置文件）；一方在游戏内「创建双人房间」并分享邀请码，另一方在游戏内输入邀请码加入，即可跨浏览器完成双人井字棋。独立服务示例上传后会由受控控制器构建镜像、启动常驻 Node 服务与独立 PostgreSQL，客户端通过同源 `/game-api` 访问并显示持久信号计数。SDK/适配器构建产物由 Core 的 `/api/v1/sdk/browser.js`、`/api/v1/sdk/cocos.js` 提供；运行口经 Caddy 将 `/api/*` 反代到 Core（WebSocket `/api/v1/ws` 共用该入口），`/game-api/*` 经令牌边缘转到当前 dedicated 容器。Cocos 示例可用 `./scripts/build-cocos-example.ps1` 重建（需要本机 Cocos Creator 3.8.8，并用 `COCOS_CREATOR_EXE` 或 `-CreatorExe` 指向可执行文件）。

**M4 版本锁定**：`relay` 游戏只有唯一 active 版本，不显示「固定」按钮、不能启动历史版本；发布新版本时旧房间关闭（`room.closed` / `RELEASE_CHANGED`），旧启动票据、SDK 令牌和 WS 票据失效。当前转发不保存消息、不重放；断线重连后由游戏自行同步状态，房主离开时按加入顺序选继任者，无继任者则关闭房间。

**M5 独立游戏服务**：`dedicated` 发行把 `client/`、`manifest.json` 与 `server/` 一起发布；`deploy-controller` 只从 `server/` context 构建镜像，创建该游戏专属的内部 Docker 网络、命名卷和独立 PostgreSQL 容器，然后以 `1000:1000`、只读根文件系统、非特权、无端口发布、受限 CPU/内存/PID 的容器运行游戏服务。服务必须通过 `healthPath` 返回 `status=ok`、release 与 protocolVersion 匹配的 JSON。升级时先构建新镜像（旧版继续服务），再进入维护期并在健康后原子切换；健康失败会重启旧容器并恢复旧路由，无法恢复则保持维护并标记 `recovery_required`。控制器的 Docker socket 只挂给受令牌保护的专用进程，不交给 Core 或游戏容器；M5 首期只支持 Dockerfile 构建，镜像包/仓库源及平台自动迁移钩子留待后续。

静态代码文档位于 `docs/static/`（由 `node tools/gen_static_docs.mjs` 生成，`--check` 校验）。

macOS 上的部署 agent 请从 [AGENTS.md](AGENTS.md) 开始；该手册给出从仓库克隆、本机原生构建、配置、验收和排错的完整路径。

## 单端口与局域网访问

Docker 网关固定发布 `0.0.0.0:28600` 一个端口：门户用 `http://localhost:28600`，各游戏用独立子域但共用同一端口，例如 `http://signal-puzzle.localhost:28600`。游戏使用不同子域而不是不同端口，子域是浏览器隔离存档、登录态和游戏代码的边界。

要让同一局域网内的手机/电脑访问，需要让 `<游戏ID>.<域名后缀>` 都能解析到这台 Mac：

1. 查看 Mac 的局域网 IPv4（例如 `ipconfig getifaddr en0`），并允许 macOS 防火墙放行 Docker/28600。
2. 临时测试可用依赖公网 DNS 的 `<Mac-IP>.nip.io` 通配解析；更稳定可自建本地 DNS（如 dnsmasq：`games.home.arpa` 与 `*.games.home.arpa` 都指向 Mac 的局域网 IP）。把 `.env` 的 `GAME_DOMAIN_SUFFIX` 改成该后缀，并把对外门户 origin 加入 `PORTAL_ORIGINS`。例如 Mac IP 为 `192.168.1.50`：

   ```dotenv
   GAME_PORT=28600
   GAME_SCHEME=http
   GAME_DOMAIN_SUFFIX=192.168.1.50.nip.io
   PORTAL_ORIGINS=http://192.168.1.50.nip.io:28600,http://localhost:28600,http://127.0.0.1:28600
   COOKIE_SECURE=false
   ```

3. 重新运行 `docker compose up -d`，手机打开 `http://192.168.1.50.nip.io:28600`；游戏地址由平台自动生成为 `http://<game-id>.192.168.1.50.nip.io:28600`。

门户和所有游戏的 HTTP、WebSocket 与 `/game-api` 都只使用这一个端口。这只适合**可信家庭局域网 HTTP 测试**，不要转发到公网或不可信 Wi-Fi。正式 HTTPS、受信证书、局域网 DNS、Tailscale 和 ARM64 验证仍属于 M6；当前 Docker 单端口运行不能替代生产安全配置。默认的 `GAME_DOMAIN_SUFFIX=localhost` 只对本机浏览器有效。

## M1 启动与首次使用

已完成 M0 的机器保留现有 `.env` 和数据库数据卷，不重新复制 `.env.example`。先确认 `.env` 中存在私有 `ADMIN_SETUP_TOKEN`（至少 24 字符）；如没有，用 PowerShell 生成随机值并写入配置：

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 32
$rng.GetBytes($bytes)
$rng.Dispose()
$token = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
Add-Content .env "ADMIN_SETUP_TOKEN=$token"
```

已有密钥时不要再次追加（如为空则替换该行）。Docker 配置使用固定单端口 28600（门户和所有游戏共用；本机游戏地址为 `http://<game-id>.localhost:28600`），PostgreSQL 宿主端口 25432。若需要指定国内 npm 镜像，可在当前终端设置 `NPM_REGISTRY` 后重新构建。运行：

```powershell
pnpm check
$env:NPM_REGISTRY="https://registry.npmmirror.com"
docker compose up -d --build
docker compose ps -a
```

打开 `http://localhost:28600`，点击「创建账号」，勾选「初始化管理员」，输入 `.env` 中的 `ADMIN_SETUP_TOKEN`（与登录密码不同），仅能成功初始化一次。随后从「发行管理」选择 `dist/signal-puzzle-1.0.0.zip`；如不存在，执行 `./scripts/build-example.ps1` 生成。发布后返回游戏库选择作品、开始游戏或沉浸模式。普通账号注册不需要管理员密钥，可选 `REGISTRATION_CODE` 限制注册。不要把管理员初始化密钥分享给亲友。

游戏开发隔离入口为 `http://<game-id>.localhost:28600`，门户只接受配置的 `PORTAL_ORIGINS`。Docker 默认可用本机浏览器验证；手机等局域网设备需配置可解析的通配子域并把它加入 `PORTAL_ORIGINS`（见「单端口与局域网访问」），正式 HTTPS/DNS 留到 M6。真实 API 冒烟测试可在 PostgreSQL 运行、`pnpm build` 与示例 ZIP 准备完成后执行 `node scripts/m1-smoke.mjs`；测试使用随机独立 schema 并清理测试文件，不修改 public schema。更多见 [M1_STATUS](docs/M1_STATUS.md)。

## M0 快速开始（Windows PowerShell）

安装 Node 22、pnpm 11.7.0、Docker Desktop，并切换到 Linux containers。确保 Docker daemon 可访问、npm 仓库可达。以下全部为本地开发（不对局域网或公网开放）：

```powershell
Copy-Item .env.example .env
pnpm install --no-frozen-lockfile
pnpm check
docker compose config --quiet
docker compose up -d --build
docker compose ps -a
curl.exe --fail http://127.0.0.1:28600/api/v1/health/ready
```

浏览器打开 `http://127.0.0.1:28600`。从 M1 开始，健康检查保留在管理员的「服务状态」。首次联网安装后须保留并提交新生成的 `pnpm-lock.yaml`，后续使用 `pnpm install --frozen-lockfile`。容器内执行 `prisma migrate deploy`，成功后才启动 Core。若检查失败，运行 `docker compose logs migrate core web`；停止开发容器使用 `docker compose down`（保留 PostgreSQL 和游戏数据卷）。不要使用 `down -v`，除非明确需要清空本地数据库和游戏发行文件。

热更新替代方式（先完成依赖安装）：

```powershell
docker compose up -d postgres redis
docker compose run --rm --build migrate
pnpm db:generate
pnpm dev
```

访问 `http://127.0.0.1:5173`，Vite 代理至 `127.0.0.1:3001`；请勿同时使用不同 Core 实例调试。开发默认 PostgreSQL 宿主端口为 25432（`POSTGRES_HOST_PORT`），Redis 为 6379，均仅绑定 loopback。修改宿主数据库端口时同步修改 `.env` 的 `DATABASE_URL`；容器内部仍通过 `postgres:5432` 连接。`.env` 中数据库密码仅限开发，Compose DSN 插值要求 URL 安全密码。生产部署将在 M6 另行完成 HTTPS、凭据、网络及镜像 digest 锁定。

无依赖离线验证：

```powershell
node --test packages/contracts/test/paths.test.mjs
docker compose config --quiet
```

示例游戏位于 `examples/signal-puzzle/`，可直接在浏览器打开 `client/index.html`。可执行 `./scripts/build-example.ps1` 生成测试 ZIP 到 `dist/`，在 M1 发行管理中上传。

工程执行与实际验证记录见 [M0_STATUS](docs/M0_STATUS.md)。

### 慢速网络下的安装与构建

项目默认保留官方 npm registry 和 Docker Hub 镜像源，pnpm 请求超时为 900000 ms、并发数为 4。若依赖安装失败，先重新执行 `pnpm install --no-frozen-lockfile`，不要删除现有缓存或提前执行 `pnpm check`（pnpm 会再次尝试补齐依赖）。确认安装成功和 lockfile 存在后再运行检查。

如需使用自己信任的 npm 镜像，可临时执行 `pnpm install --no-frozen-lockfile --registry=<trusted-https-registry>`；容器构建需另在 `.env` 配置 `NPM_REGISTRY`（本地安装的参数不会自动传给 Docker）。不得关闭 TLS 校验。Prisma 引擎二进制下载可能使用独立官方地址，npm 镜像不保证解决这部分下载问题。

若报 Docker Hub `auth.docker.io` token 请求超时，先单独执行 `docker pull caddy:2-alpine`，确认 Docker Desktop 网络、DNS 或代理能访问官方镜像仓库。在 Docker Desktop 的 Settings → Resources → Proxies（版本不同菜单可能有变化）中核对代理配置。需要使用自己的可信镜像仓库时，可在 `.env` 设置 `CADDY_IMAGE`、`NODE_IMAGE` 完整镜像引用，不必修改 Dockerfile；请确认镜像来自官方镜像的可信副本并满足目标架构。现有 redis/postgres 镜像无需因其他镜像下载失败而清理重拉。

依赖和基础镜像准备完成后分别执行 `pnpm check`、`docker compose build`、`docker compose up -d`，便于隔离下载、编译和启动错误。

## 设计文档

| 文档 | 用途 |
|---|---|
| [PRD](docs/PRD.md) | 产品需求、范围与验收 |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 系统结构与技术决策 |
| [GAME_PACKAGE_SPEC](docs/GAME_PACKAGE_SPEC.md) | 游戏发行契约 |
| [GAME_SDK_SPEC](docs/GAME_SDK_SPEC.md) | 客户端/服务端接入接口 |
| [DEPLOYMENT_SPEC](docs/DEPLOYMENT_SPEC.md) | 发布与容器生命周期 |
| [STORAGE_AND_BACKUP_SPEC](docs/STORAGE_AND_BACKUP_SPEC.md) | 素材、版本与存档备份 |
| [DATABASE_DESIGN](docs/DATABASE_DESIGN.md) | 平台数据模型 |
| [GODOT_FEASIBILITY](docs/GODOT_FEASIBILITY.md) | Godot Web 可行性 |
| [ROADMAP](docs/ROADMAP.md) | 分阶段实现及测试计划 |
| [M2_STATUS](docs/M2_STATUS.md) | M2 发布存储、NAS 配置与验收记录 |
| [M3_STATUS](docs/M3_STATUS.md) | M3 SDK、备份、活动、Cocos 示例与验证记录 |
| [M4_STATUS](docs/M4_STATUS.md) | M4 房间/邀请码、WS 转发、断线重连、版本锁定与验证记录 |
| [M5_STATUS](docs/M5_STATUS.md) | M5 受控容器、独立 DB/卷、维护回退、独立服务示例与验证记录 |

阅读顺序：PRD → ARCHITECTURE → GAME_PACKAGE_SPEC → 其余模块规范 → ROADMAP。

已确认的产品规则以 PRD 为准；工程默认值可以在实现阶段调整。文档中的示例域名、路径、资源限额均不是现有部署配置。
