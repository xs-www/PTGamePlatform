# `apps/core/src`

> NestJS Core：账号、发行、运行时、存储、M3 SDK/活动/备份、M4 房间/WS，以及 M5 dedicated 发布编排。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `activity.service.ts` | M3–M5 游戏会话与活动服务：启动票据兑换、SDK 令牌、心跳计时、成就解锁、摘要与 dedicated 上下文。 | [查看](./activity.service.ts.md) |
| `api-error.ts` | 构造带业务 error code 的 HttpException，供全局异常过滤器统一序列化。 | [查看](./api-error.ts.md) |
| `api-exception.filter.ts` | 把 Nest/未知异常统一为 { code, message, requestId }，并写入 X-Request-Id。 | [查看](./api-exception.filter.ts.md) |
| `app.module.ts` | NestJS 组合根：集中注册 M1–M5 控制器与共享服务。 | [查看](./app.module.ts.md) |
| `asset.service.ts` | 公共素材包发布/下载/预览：校验 manifest、非执行扩展名与位图字节，复用 StorageService。 | [查看](./asset.service.ts.md) |
| `auth.controller.ts` | 账号 HTTP 入口：me/register/login/logout/profile/password 路由转发到 AuthService。 | [查看](./auth.controller.ts.md) |
| `auth.service.ts` | 本地账号服务：scrypt 密码、HttpOnly 会话 cookie、Origin 校验、登录限流与受保护请求身份解析。 | [查看](./auth.service.ts.md) |
| `backup.controller.ts` | 备份 REST 入口：SDK Bearer 路由与门户 cookie 路由并列，输出原始字节或备份列表。 | [查看](./backup.controller.ts.md) |
| `backup.service.ts` | 玩家不透明备份服务：声明源校验、短期上传令牌、内容校验落盘与所有权范围查询。 | [查看](./backup.service.ts.md) |
| `db.service.ts` | 共享 PrismaClient 的 Nest provider，负责连接实例生命周期。 | [查看](./db.service.ts.md) |
| `deployment.service.ts` | M5 Core 侧部署编排客户端：把发行包的 server/ 上下文打包交给受控控制器、触发构建并等待健康部署结果。 | [查看](./deployment.service.ts.md) |
| `game.controller.ts` | 游戏库、发行上传、版本下载与运行时文件 HTTP 入口（M1–M4）。 | [查看](./game.controller.ts.md) |
| `game.service.ts` | 游戏发行/版本选择/运行时文件解析与活动摘要聚合（M4 relay 锁定、M5 受控独立服务发布/回退）。 | [查看](./game.service.ts.md) |
| `health.controller.ts` | 健康检查 HTTP 入口：live 仅表示进程存活，ready 通过 HealthService 检查依赖。 | [查看](./health.controller.ts.md) |
| `health.service.ts` | PostgreSQL 与 Redis 就绪探测，向 ready 路由返回依赖状态。 | [查看](./health.service.ts.md) |
| `main.ts` | Core 启动入口：加载根 .env、注册 /api/v1 前缀与全局异常过滤器，监听配置端口。 | [查看](./main.ts.md) |
| `manifest.ts` | M4/M5 发行 manifest 的类型切片、能力过滤、房间参数、server 描述与 SDK context 纯函数。 | [查看](./manifest.ts.md) |
| `playtime.ts` | 游玩时长纯计算：合并重叠/相邻区间、累计秒数并按 UTC 日拆账。 | [查看](./playtime.ts.md) |
| `realtime.service.ts` | M4 WebSocket 网关：一次性连接票据认证、成员级广播、消息序号/限额、断线重连提醒与版本失效。 | [查看](./realtime.service.ts.md) |
| `room.controller.ts` | M4 房间 HTTP 入口：游戏 Bearer 会话的房间创建/加入/离开/查询与一次性 WS 票据。 | [查看](./room.controller.ts.md) |
| `rooms.service.ts` | M4 平台房间控制面：创建/加入/离开、邀请码限流、成员继任、断线期与一次性 WS 票据。 | [查看](./rooms.service.ts.md) |
| `runtime-origin.ts` | 运行时游戏 origin 的纯计算：由游戏 slug 与 GAME_SCHEME/GAME_DOMAIN_SUFFIX/GAME_PORT 得出。 | [查看](./runtime-origin.ts.md) |
| `sdk.controller.ts` | M3 SDK HTTP 入口：票据兑换、心跳/结束、成就以及 SDK 浏览器 bundle 输出。 | [查看](./sdk.controller.ts.md) |
| `storage.service.ts` | 不可变 SHA-256 热/冷存储服务：Blob 读写校验、NAS 归档/恢复队列、缓存保护与清理。 | [查看](./storage.service.ts.md) |
| `zip.ts` | 无第三方依赖的经典 ZIP 严格读写：校验中央目录/本地头/CRC/大小/路径并重建可移植 ZIP。 | [查看](./zip.ts.md) |

## 模块契约

- 每个 Core 实例独占本机热存储；StorageService.exclusive 串行所有存储读写与回收。
- 发行版本不可覆盖，新 active 版本仅允许 SemVer 递增；M5 接受 singleplayer、relay 与 Dockerfile dedicated，仍拒绝 image-archive/registry 来源。
- 错误响应统一为 { code, message, requestId }；SDK 令牌与启动票据只以 SHA-256 哈希存库。
- relay 只有 active 版本可启动；升版事务关闭旧房间、结束旧会话并撤销令牌，WS 每条 relay 消息仍复核成员与 active。
- dedicated 先构建镜像，再进入维护期；控制器健康成功后才切 active/路由，健康失败优先回退旧容器，恢复失败进入 recovery_required。
