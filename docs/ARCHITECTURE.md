# 系统架构设计

版本 0.1；实施前基线。

## 1. 技术选型

TypeScript monorepo（pnpm workspace）；React + Vite + React Router + TanStack Query；NestJS REST/OpenAPI + 原生 WebSocket 协议；PostgreSQL + Prisma 迁移；Redis 用于瞬时房间状态、限流、连接协调（持久发布任务由 PostgreSQL 保证）；Caddy 入口反代，独立静态资源服务；Docker Compose + Buildx。选用受维护的 Node LTS、PostgreSQL、Redis 发行版，实施时记录并锁定版本及镜像 digest，不使用 latest。测试采用 Vitest、Playwright、真实 PostgreSQL/Redis 集成测试。

采用模块化单体而非过早拆分微服务；独立 Web、Core、Realtime（可与 Core 同进程开始）、Worker、受限部署控制器。Core 与 Worker 可共享业务库但职责分离。管理员不通过应用执行任意 shell。

## 2. 组件与边界

```mermaid
flowchart TD
  B[PC 或手机] --> E[Caddy HTTPS]
  E --> W[Web Portal / Admin]
  E --> C[Core API / WebSocket]
  E --> R[Game Runtime静态文件服务]
  E --> G[独立游戏服务端]
  C --> P[(PostgreSQL)]
  C --> Q[(Redis)]
  C --> J[持久任务 Worker]
  J --> D[部署控制器]
  D --> G
  J --> S[本地内容存储]
  S --> N[已挂载 NAS]
  R --> S
  G --> GD[(独立游戏数据库)]
  G --> C
```

| 模块 | 责任 |
|---|---|
| Web | 游戏库、详情、个人中心、管理 UI，受控播放壳 |
| Identity | 用户、凭据、会话、外部身份绑定接口 |
| Registry | 游戏、版本、能力、依赖、玩家固定版本、唯一激活版本 |
| Runtime | 路径解析、启动票据、可信播放壳、资源 MIME、跨源策略 |
| Deployment | 校验、发布状态机、容器、健康检查及恢复 |
| Storage | Blob、NAS 归档、缓存、素材与不透明备份 |
| Social/Realtime | 房间、邀请码、消息转发、后续好友 |
| Activity | 游戏会话、时长、成就 |

推荐目录：`apps/web`, `apps/core`, `apps/worker`, `apps/runtime`, `apps/deploy-controller`, `packages/contracts`, `packages/sdk`, `packages/cocos-adapter`, `infra`, `examples`, `docs`。先按六个职责建立模块；不必为每个业务域独立部署服务。

## 3. 浏览器与网络边界

使用固定平台 origin `https://portal.example.test`，运行域 `https://<game-id>.games.example.test`（示例，不代表真实配置）。各游戏独立 origin，版本位于路径 `/r/<version>/`，存储按 game origin 隔离，游戏负责版本兼容。NAS 路径/容器 IP 不暴露给浏览器。局域网 DNS 或本地解析需覆盖游戏子域；开发也支持每游戏独立端口。HTTPS 在 LAN 需安装受信 CA 或使用可获得证书的自有域名；裸 IP HTTP 仅供有限开发测试，OPFS 等安全上下文能力可能不可用。

嵌入模式：平台壳 iframe 设置最小 sandbox 权限，跨 origin 时按需求启用 scripts/same-origin、fullscreen，默认禁用任意顶层导航、弹窗；CSP frame-ancestors 仅允许可信播放壳。独立全屏：顶层平台播放壳铺满整个视窗，内部 iframe 保持同一安全模型（避免向游戏传递平台登录 Cookie）；浏览器不支持 Fullscreen API 时退化为 CSS 沉浸式。两模式共享启动协议。

平台 Cookie 仅绑定平台主机、HttpOnly、Secure、适当 SameSite；CSRF 校验、限流、密码 Argon2id、会话撤销、敏感操作重验证。外部 OIDC 预留 Authorization Code + PKCE，验证 issuer、audience、state、nonce；绑定不以同名邮箱作为凭据。游戏通过短时、单次启动票据换取限定 game/release/player/scopes 的会话令牌；不发送平台密钥。详见 SDK。

管理 API 私有入口 + 最小 admin 权限；严禁普通游戏访问 Docker socket、宿主路径、核心 DB。平台网络与逐游戏私有网络分离；游戏服务只允许必要入口与经过授权的 Core API。公网开放后只暴露 HTTPS，入站 IPv6 防火墙需实际验证。独立容器端口不直接发布；Mac Docker Desktop 的 IPv6 主机转发须现场实测，必要时宿主反代或另行配置。

## 4. 持久性与性能

PostgreSQL 为平台状态唯一真相；Redis 丢失不影响发布、账号、备份记录，短期房间可失效。磁盘对象不可变、哈希校验；原子更新活跃发布指针，避免前端与服务端混用。服务重启时重建任务租约和容器实际状态。版本缓存按引用/租约回收。Caddy 静态版本资源长缓存；入口及活跃版本查询 no-cache，上传/下载流式处理。WebSocket 限定 origin、会话、房间和速率。

## 5. 运维指标

健康检查、结构化日志（不记录密钥、存档内容）、发布审计、任务重试次数、NAS 在线状态/队列、磁盘剩余、容器健康、WS 连接数。首版无需承诺高可用；维护窗口可接受。Redis、DB、管理服务不对公网直连。

## 6. 依据及待验证

- Docker 多架构：https://docs.docker.com/build/building/multi-platform/
- Docker 权限：https://docs.docker.com/engine/security/
- 跨源通信：https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
- 各项工程选型为提案确认后的默认实现策略，真实域名、挂载、证书与 ARM64 镜像尚未现场验证。
