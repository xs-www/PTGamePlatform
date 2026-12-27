# AGENTS.md — macOS 部署代理手册

本文件面向在 macOS 上从本仓库部署 GamePlatform 的 coding agent。先读本文件，再按需读 [`README.md`](README.md)、[`docs/static/README.md`](docs/static/README.md)、[`docs/M5_STATUS.md`](docs/M5_STATUS.md)。只做部署时不要先通读业务源码。

## 目标、事实与完成标准

目标是在 macOS Docker Desktop（Linux containers）上从干净 clone 部署 M1–M5，并**用 Mac 本机架构重新构建镜像**。

- 已实际验证的是 Windows Docker Desktop / `linux/amd64`（见 M5_STATUS）。**macOS / Apple Silicon 尚未实机验证**，本文件是待执行的部署流程，不是已通过证明。
- 默认这是**可信家庭局域网 / 本机 HTTP 测试部署**。M6 的 HTTPS、受信 DNS、真实 NAS 与 ARM64 验收尚未完成；不要把 28600 转发到公网。
- 只有全部满足以下条件，才能向用户报告“部署成功”：
  - 已实际运行并记录 `uname -m`、`docker version`、`node --version`、`pnpm --version`、`git rev-parse --short HEAD`；
  - `pnpm check` 退出 0；
  - `docker compose ps -a` 中 `postgres`、`redis`、`core`、`deploy-controller` healthy，`web` running，`migrate` exited 0；
  - `GET http://127.0.0.1:28600/api/v1/health/ready` 返回 200 且依赖 `ok`；
  - `GET http://127.0.0.1:3101/health/ready` 返回 `ok`；
  - `node scripts/m5-smoke.mjs` 退出 0 并打印 `M5 E2E PASS`；
  - `docker image inspect gameplatform-core --format '{{.Architecture}}'` 与 daemon 架构一致（Apple Silicon 应为 `arm64`）。
- 未执行的浏览器、手机、NAS 或 ARM64 检查必须明确写“未验证”，不能把计划当结果。

## 禁止事项

- 不读取或输出 `.env` 的密钥值；需要检查时只显示键名或“已设置”。不提交 `.env`、`.data`、`dist`、`node_modules`。
- 不执行 `docker compose down -v`、`docker volume prune`、`docker system prune`。那会清空 PostgreSQL、发行文件、独立游戏数据库和控制器路由状态。停止服务只用 `docker compose down`。
- Apple Silicon 上不要使用 `--platform linux/amd64`，不要使用 Windows 构建的镜像、容器或数据卷；不要在 Compose 中硬编码 `platform:`。先检查并清除 shell 里的 `DOCKER_DEFAULT_PLATFORM=linux/amd64`。
- Docker socket 只挂给 `deploy-controller`。不要给 `core`/`web` 增加 socket、特权或宿主端口。
- 保持 `COOKIE_SECURE=false` 仅用于可信 LAN HTTP；不要把 `GAME_SCHEME` 改成 `https` 而没有实际 TLS。
- 不要手改 `docs/static/`。文档变更后运行 `node tools/gen_static_docs.mjs` 和 `--check`。

## 1. 环境和获取仓库

需要 Node 22.13–22.x、pnpm 11.7.x、Docker Desktop（macOS 版，Linux containers）和 Git。

```bash
git clone https://github.com/xs-www/PTGamePlatform.git
cd PTGamePlatform

git rev-parse --short HEAD
node --version
corepack enable
corepack prepare pnpm@11.7.0 --activate   # 失败时用 npm install -g pnpm@11.7.0
pnpm --version

docker info --format '{{.OSType}}/{{.Architecture}}'
# Apple Silicon 预期 linux/arm64；Intel 为 linux/amd64
docker version --format '{{.Server.Version}}'
docker compose version
uname -m
printf '%s\n' "${DOCKER_DEFAULT_PLATFORM:-unset}"
```

如果 Node 不在 22.13–22.x，先安装正确版本；不要用 `--ignore-engines` 绕过。若 `DOCKER_DEFAULT_PLATFORM` 被强制为 amd64，在当前 shell 执行 `unset DOCKER_DEFAULT_PLATFORM`。已有 Mac 仓库更新时用 `git pull --ff-only`，不要重新 clone 覆盖 `.env` 或数据卷。

## 2. 配置 `.env`（密钥不进 Git）

仅首次部署：

```bash
cp .env.example .env
chmod 600 .env
```

用 `openssl rand -hex 32` 生成并写入 `.env`（不打印、不提交）：

- `ADMIN_SETUP_TOKEN`：至少 24 字符；首次创建管理员时使用，和用户登录密码不同。
- `DEPLOY_CONTROLLER_TOKEN`、`DEPLOY_EDGE_TOKEN`：两个**互不相同**的随机值，至少 24 字符；不要用 Compose 的开发默认值。
- `POSTGRES_PASSWORD` 与 `DATABASE_URL` 中的密码必须一致；建议 URL 安全随机值（`openssl rand -hex 24`）。
- 首次本地验证保持 `GAME_PORT=28600`、`GAME_SCHEME=http`、`GAME_DOMAIN_SUFFIX=localhost`、`PORTAL_ORIGINS` 包含 `http://localhost:28600` 和 `http://127.0.0.1:28600`、`COOKIE_SECURE=false`。
- 首次部署把 `NAS_ID`、`NAS_ROOT`、`NAS_HOST_ROOT` 留空（不启用 NAS）；不要和 `compose.nas.yaml` 混用到未准备好的宿主机路径。
- 其余 M3/M4/M5 TTL 与部署超时保持 `.env.example` 默认即可。

如果已有 Mac 数据库卷，**不要重新生成** `POSTGRES_PASSWORD` 或覆盖已有 `.env` 密钥，否则旧卷密码不匹配。

### 局域网/手机访问（可选，M6 前的 HTTP 测试）

先在 Mac 上取当前活跃网卡 IP（`en0` 常是 Wi-Fi，但不要假定；以实际网卡为准）：

```bash
ipconfig getifaddr en0
```

例如 IP 是 `192.168.1.50`，把 `.env` 改成：

```dotenv
GAME_DOMAIN_SUFFIX=192.168.1.50.nip.io
PORTAL_ORIGINS=http://192.168.1.50.nip.io:28600,http://192.168.1.50:28600,http://localhost:28600,http://127.0.0.1:28600
GAME_SCHEME=http
COOKIE_SECURE=false
```

确认 Mac 防火墙允许 Docker/28600；手机打开 `http://192.168.1.50.nip.io:28600`。游戏地址会变成 `http://<game-id>.192.168.1.50.nip.io:28600`。`*.nip.io` 依赖公网 DNS；不行就停下来报告，不要擅自改系统 DNS。**不要在路由器做端口转发，不要把 28600 暴露到公网。**

修改 `.env` 后重新创建读取环境变量的服务：`docker compose up -d --force-recreate`（只重跑 core/web/controller 也可以，但不要加 `-v`）。

## 3. 安装依赖与检查

```bash
pnpm install --frozen-lockfile
pnpm check
node tools/gen_static_docs.mjs --check
```

若下载很慢，可在当前 shell 临时设国内镜像后重试（不要修改 lockfile）：

```bash
export NPM_CONFIG_REGISTRY=https://registry.npmmirror.com
export NPM_REGISTRY=https://registry.npmmirror.com
```

`pnpm check` 覆盖 lint、typecheck、契约/Core/SDK/adapter/controller 测试和生产构建。失败时保留完整错误并先定位；不要删除 `pnpm-lock.yaml`、不用 `pnpm install --no-frozen-lockfile` 掩盖问题。

## 4. 生成示例 ZIP 并构建启动

官方脚本是 PowerShell；Mac 若已装 PowerShell（`brew install --cask powershell`）可执行：

```bash
pwsh -File scripts/build-example.ps1
```

没有 `pwsh` 时用 macOS 自带 `zip`（`-D` 不写目录条目；排除 `.DS_Store`）：

```bash
mkdir -p dist
(cd examples/signal-puzzle  && zip -rDq ../../dist/signal-puzzle-1.0.0.zip  manifest.json metadata client -x '*.DS_Store')
(cd examples/cocos-signal  && zip -rDq ../../dist/cocos-signal-1.0.0.zip  manifest.json metadata client -x '*.DS_Store')
(cd examples/signal-duel   && zip -rDq ../../dist/signal-duel-1.0.0.zip   manifest.json metadata client -x '*.DS_Store')
(cd examples/signal-station && zip -rDq ../../dist/signal-station-1.0.0.zip manifest.json metadata client server -x '*.DS_Store')
```

这是 PowerShell 脚本的等价备选，Mac 上需在门户上传时确认真实预检通过。

```bash
docker compose config --quiet
docker compose up -d --build
```

首次构建在慢网络下可能要 10–30 分钟以上（尤其下载 pnpm/Prisma 依赖）；不要中途打断或重复启动。Compose 会等待 PostgreSQL healthy，执行 `migrate`，再启动 `deploy-controller`、`core`、`web`。`migrate` 退出码 0 后应为 `Exited (0)`，不是故障。

## 5. 验收与首次使用

```bash
docker compose ps -a
docker compose logs --tail=100 migrate
curl -fsS http://127.0.0.1:28600/api/v1/health/ready
curl -fsS http://127.0.0.1:3101/health/ready
docker compose exec -T web caddy validate --config /etc/caddy/Caddyfile
docker image inspect gameplatform-core --format '{{.Architecture}}'
```

在浏览器打开 `http://localhost:28600`（或配置后的局域网门户）：点击「创建账号」，勾选「初始化管理员」，填入 `.env` 的 `ADMIN_SETUP_TOKEN`，设置独立的登录密码。管理员初始化只能成功一次。

没有浏览器工具时，可走同一套 API；必须带门户 Origin，cookie 存在被忽略的临时目录，不要把密码/token/cookie 写入仓库或汇报：

```bash
# 用户管理员密码由用户提供；不要自作主张设定并记录明文。
mkdir -p .data
curl -fsS -c .data/admin.cookies -X POST http://localhost:28600/api/v1/auth/register \
  -H 'Origin: http://localhost:28600' -H 'Content-Type: application/json' \
  --data '{"username":"admin","password":"<至少8字符的管理员密码>","adminToken":"<ADMIN_SETUP_TOKEN>"}'

# 上传示例（发行响应成功后再继续；dedicated 会花时间构建 Dockerfile）
curl -fsS --max-time 1800 -b .data/admin.cookies -X POST http://localhost:28600/api/v1/admin/releases \
  -H 'Origin: http://localhost:28600' -H 'Content-Type: application/zip' \
  --data-binary @dist/signal-station-1.0.0.zip
```

最后跑真实 Docker 冒烟（启动临时 Core/随机隔离 schema，不修改 public schema；需要运行的 `deploy-controller` 和 `.env` 密钥）：

```bash
node scripts/m5-smoke.mjs
```

它验证 dedicated Dockerfile 构建、受限容器、独立网络/PostgreSQL/卷、健康门禁、维护期、坏版本回退、升级数据保留和旧 release/令牌锁定。首次运行会在 Mac 上构建 `signal-station` 镜像并等待一次 `DEPLOY_HEALTH_TIMEOUT_SECONDS`（默认 30 秒）的坏健康测试，给足时间。看到 `M5 E2E PASS` 才算通过。建议继续跑 `node scripts/m1-smoke.mjs` 到 `m4-smoke.mjs` 做回归（依次执行）。

门户中打开「信号站」应看到「独立服务」、服务协议 `v1`、服务状态「运行中」；点击「发送一次信号 +1」应写入独立 PostgreSQL 并解锁「首次发送信号」。

## 6. 更新、停止与排错

更新已部署的 Mac：

```bash
git pull --ff-only
pnpm install --frozen-lockfile
pnpm check
docker compose up -d --build
docker compose ps -a
```

不要为更新而删除数据卷或重新生成 `.env`。停止：`docker compose down`（保留数据）；重新启动：`docker compose up -d`。

- 先看 `docker compose logs --tail=200 migrate core web deploy-controller`。`migrate` 非 0、`core` 不 healthy、`deploy-controller` 反复重启都算失败；不要继续声称成功。
- 构建慢先确认仍在下载/构建，不要删 lockfile；可临时换 npm 镜像。网络中断后重新 `docker compose up -d --build` 通常可续跑缓存。
- 端口冲突检查（不要杀无关进程）：`lsof -nP -iTCP:28600 -sTCP:LISTEN`，以及 25432、6379、3101。`POSTGRES_HOST_PORT` 变更时同步 `.env` 的 `DATABASE_URL` 主机端口；Compose 内 Core 仍连接 `postgres:5432`。
- `exec format error` 或镜像架构不一致：确认 `docker info` 是 `linux/arm64`（Apple Silicon），删除本地错误架构镜像后在本机从 Dockerfile 重建；不要引入 Windows 镜像。不要为通过而加 `platform: linux/amd64`。
- `deploy-controller` 报 Docker socket/网络失败：确认 Docker Desktop 正在运行且当前用户有权限；只有该服务应挂 `/var/run/docker.sock`。查看 `docker compose logs deploy-controller`。
- `m5-smoke` 失败先保留日志和 `docker ps -a --filter label=gameplatform.managed=true` 结果。脚本按随机 `gameplatform.game=<id>` 标签清理；不要手工清空公共数据库或所有卷。
- 旧 release 启动出现 `VERSION_LOCKED`、旧页面出现 `RELEASE_CHANGED`、维护期出现 `GAME_MAINTENANCE` 是设计行为，不是故障。

## 7. 边界（部署完成后可报告的范围）

M5 首期只接受 `source.type=build` 的 Dockerfile，不执行 registry/image-archive 来源；没有自动备份/迁移钩子、管理员 recovery 操作页或持续健康 watchdog；`/game-api` 尚未通过平台私有票据验证游戏服务端玩家身份。`recovery_required` 表示保持维护，需要人工介入，不能当作成功。M6 尚未实现正式 HTTPS、受信局域网 DNS、真实 NAS 归档与 ARM64 双架构验收。详细边界见 [`docs/M5_STATUS.md`](docs/M5_STATUS.md)。

完成汇报至少包含：HEAD 短哈希、`uname -m`、Docker daemon 架构、Node/pnpm 版本、`pnpm check` 是否通过、`deploy-controller`/Core 健康结果、`m5-smoke` 实际输出、是否已创建管理员，以及未执行的检查。不要包含任何密钥、密码或 token。
