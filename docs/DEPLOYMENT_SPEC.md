# 部署与发布规范

版本 0.1。

## 1. 环境

Windows Docker Desktop 使用 Linux 容器、linux/amd64；Mac Studio 使用 linux/arm64，Docker Compose 常驻。开发源码挂载按需，生产固定镜像 digest。核心服务镜像以 Buildx 发布双架构，例如 `docker buildx build --platform linux/amd64,linux/arm64 --tag <registry>/<image>:<version> --push .`（模板；实际仓库待配置）。开发机导出的 amd64 镜像不默认可用于 ARM64；镜像包导入时校验架构，优先生产原生构建。平台管理的游戏也是独立 Docker 容器，不采用 Docker-in-Docker。

环境变量/配置项：`PUBLIC_BASE_URL`, `GAME_DOMAIN_SUFFIX`, `ADMIN_BASE_URL`, `DATA_ROOT`, `NAS_ROOT`, `NAS_SENTINEL`, `MIN_FREE_BYTES`, `DATABASE_URL`, `REDIS_URL`, `SESSION_SECRET`, `DEPLOY_CONTROLLER_ENDPOINT`, `OIDC_ENABLED=false`。秘密从仅管理员可读的 env/secret 文件注入，不进源码、镜像、日志或前端。生产 `DATA_ROOT` 为本机路径，`NAS_ROOT` 指向已挂载的目录，实际值由部署者填入；Windows 本地测试用独立临时目录模拟 NAS。

## 2. Compose 与控制器

核心 Compose：web、core、worker、runtime、postgres、redis、Caddy（如已有宿主网关则交由现有网关）。独立部署控制器是唯一有 Docker 控制权限的进程，限于 private socket/专用网络、严格鉴权、非公网。Docker socket 本质高权限，隔离控制器不能被当作安全沙箱；仅接收已授权且完整校验的发布 ID，重新从不可变发行记录生成白名单参数，禁止任意用户参数透传或宿主 shell。以 label 归属游戏/版本追踪容器，操作仅限 GamePlatform 管理资源。

容器最小权限：非 root、默认 drop capabilities、no-new-privileges、只读根文件系统（明确数据卷/tmpfs 例外）、限制 CPU/内存/PID，禁止 privileged、host network、host PID/IPC、设备、任意 bind mount、Docker socket、任意发布端口、未知 Compose 扩展、生产 core secret 注入。游戏独立私有网络、专属数据卷及 DB 凭据，网关仅访问声明服务端口，平台 API 调用用最小 scopes，限制出网（构建阶段必要依赖例外）。如游戏确有额外权限要求，需人工审核，不自动放宽。

三种导入：Dockerfile 源构建（自研可信包，独立 builder，无核心凭据）；预构建 OCI/Docker 镜像包（校验架构/digest）；仓库镜像 digest（仓库 allowlist）。不盲目执行发行包 Compose；生成受控配置，数据库服务使用平台批准镜像或受审查扩展。首期仅 Dockerfile 构建，其他两种按路线扩展。

## 3. 发布事务

`uploaded → validating → staged → building → ready_to_activate → activating → active`；失败状态 `failed` 或 `recovery_required`。Job 独立 `queued/running/retry/complete/failed`，持久记录请求、状态、attempt、lease、日志摘要。每个 game 加互斥锁，幂等执行；Worker 重启重新协调实际容器、release 指针和归档任务。

1. 上传流式校验配额，写 staging；严格检查 ZIP 文件名、manifest、依赖、内容哈希、引擎/模式、SDK 版本。
2. 安装不可变资源、准备素材依赖、构建和校验镜像（独立服务）。旧版本继续在线。
3. 单机：一次事务设置 active release 并创建旧版归档任务；已启动会话保持原版本租约，新启动遵守固定/最新选择。
4. 联网：进入维护模式，禁止新启动/加入，通知旧会话退出、撤销票据及旧房间。停止旧服务写入，执行游戏声明的持久数据备份，必要时迁移数据。启动候选容器，确认健康及 server release 标识（例如 `/healthz` 返回 `status`, `release`, `protocolVersion`）。
5. 健康成功后，原子变更 Registry 活跃指针和服务路由映射（运行时每次启动解析状态），解除维护。缓存旧前端即使浏览器仍持有，也无法通过旧 release 建立联网会话；版本检查失败返回 `RELEASE_CHANGED`，提示刷新。不允许多版本服务端同时提供玩家访问。
6. 失败则保持维护模式或按明确的数据恢复策略恢复旧容器与旧数据，验证一致后恢复访问。无法安全回退进入 `recovery_required`，管理员处理。绝不只回滚前端后继续开放不匹配数据库。
7. 旧版归档异步执行，与 NAS 在线状态解耦。

单机历史固定需要 materialize 任务完成才能启动；固定和运行租约均防止回收。联网版本回退只能管理员走上述全量发布流程，不向玩家暴露版本选择。

## 4. 持久化游戏与运维

专用容器 restart policy `unless-stopped`，开机后协调检查，自动恢复停止的应运行实例（维护/禁用状态除外），不得无限重启故障版本。游戏 DB/世界存储使用独立命名卷，版本升级不得删除卷。游戏定义应用级 quiesce/backup/restore/migrate 钩子或管理员执行计划，不能盲复制正在写入的 DB 文件。备份恢复先验证隔离环境；失败保留数据和操作记录。平台可管理启停、查看限量日志、重启、导入，删除需要二次确认与引用检查。

## 5. 网络与上线

先本地 HTTPS 测试；Mac Studio 配好本机路径、NAS 挂载验证标记、私有管理入口、LAN DNS、受信任证书，映射 Caddy HTTPS/WSS。若 Tailscale 管理可达，通过私有网络入口使用；不强依赖公网 Authentik。公网 IPv6 仅后续设置 DNS AAAA、路由器 IPv6 入站、防火墙和实际外网 HTTPS 测试；不对公网开放 PostgreSQL/Redis/管理端口。Mac Docker Desktop 主机共享目录与 IPv6 访问方式需要在真实机器验证，不能用当前 Windows 测试替代。

参考：https://docs.docker.com/build/building/multi-platform/ 、https://docs.docker.com/engine/security/
