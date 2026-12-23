# M0 实施与验收记录

日期：2026-12-23。结论：Windows 开发环境主线验收通过，可进入 M1；ARM64 构建与故障恢复仍待专项验证。

## 完成内容

- pnpm workspace / TypeScript 基础配置、Core（NestJS）和 Web（React+Vite）工作区；为 Worker、Runtime、部署控制器与 SDK 保留明确接口规划目录。M0 不挂载 Docker socket。
- PostgreSQL Prisma 初始 schema/迁移，仅创建基础元数据表；Redis 与数据库实际就绪检查，HTTP `/api/v1/health/live` 和 `/api/v1/health/ready`（依赖不就绪返回 503）。
- Compose 配置 Postgres、Redis、一次性 migrate、core、web/Caddy；健康检查与迁移启动顺序、仅 loopback 网络暴露；Dockerfile core/migrate/web 多阶段构建，CI 包含 amd64/arm64 构建矩阵。
- Manifest draft-07 JSON Schema、路径/条目预检、声明文件匹配、备份源/卷声明、Godot 实验开关；原生 JS 测试和 AJV 集成测试；原创 HTML5 信号灯谜题发行包示例。

## 实际验证

| 项目 | 结果 |
|---|---|
| Node 22.23.2 / pnpm 11.7.0 / Docker CLI 与 Compose/Buildx | 已发现 |
| Node 原生测试 `node --test packages/contracts/test/paths.test.mjs` | 25 项通过 |
| Python jsonschema Draft7Validator | schema 合法、12 个正反例通过（非 AJV 实际运行） |
| `docker compose config --quiet` | 通过 |
| 示例源文件及生成 ZIP | 已生成；ZIP 不作为 Git 源文件提交 |
| npm 仓库 / pnpm 本地 store | 用户使用镜像源安装成功，lockfile 已生成 |
| ESLint/TypeScript/Vite/NestJS 编译、AJV 集成测试 | 用户完整 `pnpm check` 通过，4 项 AJV 测试通过 |
| Docker daemon / 运行服务 / Prisma 迁移 | Windows 实机启动通过；页面显示 Core 已连接、PostgreSQL 和 Redis 就绪（迁移服务启动顺序及元数据表检查已生效） |
| ARM64/AMD64 容器构建 | Windows AMD64 三个镜像构建成功；ARM64 待验证 |

真实 `pnpm-lock.yaml` 已存在；后续安装优先使用 frozen lockfile。镜像 tag 为开发基线，生产需固定 digest。当前尚未执行 CI。

## 安全预检边界

`packages/contracts/src/index.mjs` 只检查提供的逻辑条目元数据（文件/目录类型、规范化相对路径、重复/前缀冲突、声明字节配额、manifest 语义）；不是完整 ZIP 解压安全实现。M1 上传处理必须独立限制真实流式展开字节、文件个数、压缩率、特殊链接、文件路径的实际目标，并使用私有暂存及原子提交，禁止直接信任 ZIP header。JSON Schema 与业务校验必须一起调用，禁止仅凭 JSON Schema 放行。M0 没有真实上传、账号、NAS、游戏部署、凭据或玩家数据功能。

## 待执行验收步骤

2026-12-23 用户实际 Windows 终端已确认依赖安装、`pnpm check`（25 个离线/4 个 AJV 测试、lint、typecheck、前后端 build）、Caddy 镜像拉取及 core/web/migrate 三个镜像构建全部成功。首次启动时 PostgreSQL 宿主端口 5432 绑定失败，已改为可配置 `POSTGRES_HOST_PORT=25432`；容器内仍使用 5432。用户提供的实机页面截图确认 28600 入口与三项服务检查均就绪，继续采用 PostgreSQL + Redis。此证据来自用户截图，未在受限代理终端独立重跑容器。

后续专项验证：停 Redis 后 readiness 为 503、恢复后可重新就绪；检查迁移日志和数据卷重启持久性；执行 Buildx 双架构镜像构建或 GitHub Actions，检查 ARM64 构建产物与实机运行。上述专项验证并未完成，不阻塞 M1 的 Windows 开发主线。
