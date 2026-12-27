# `apps/core/src/app.module.ts`

> 作用：NestJS 组合根：集中注册 M1–M5 控制器与共享服务。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `AppModule` | L31 |

## 契约与约束
- 所有控制器共享同一个 DbService；StorageService 是单进程串行化存储访问的唯一入口。
- M3 的 ActivityService/BackupService 作为单例注入，不跨进程共享内存队列。
- M4 的 RealtimeService 在 Core HTTP 服务器上挂载 /api/v1/ws；房间控制面与 WebSocket 共用单例。
- M5 的 DeploymentService 通过内网令牌调用 deploy-controller，只有发布编排时会等待受控容器结果。

模块索引：[apps/core/src](./README.md)
