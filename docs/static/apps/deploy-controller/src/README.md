# `apps/deploy-controller/src`

> M5 受控部署控制器：Dockerfile 构建、白名单容器/网络/独立 DB/卷、健康门禁、回退与 /game-api 边缘。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `controller.ts` | M5 受控 Docker 部署器：固定镜像构建、独立网络/卷/PostgreSQL、受限游戏容器、健康检查、回退与路由状态。 | [查看](./controller.ts.md) |
| `main.ts` | 部署控制器进程入口：解析令牌/端口/Docker 配置，加载路由状态并启动控制/边缘 HTTP 服务。 | [查看](./main.ts.md) |
| `server.ts` | M5 控制器 HTTP 入口与游戏访问边缘：受令牌保护的控制面，以及按 game Host 转发 /game-api 的边缘代理。 | [查看](./server.ts.md) |
| `spec.ts` | 部署控制器对 dedicated 运行时描述的独立白名单校验：端口、健康路径、卷、数据库与资源。 | [查看](./spec.ts.md) |

## 模块契约

- 只操作带 gameplatform.managed 标签的受控资源；容器以 releaseId 命名，不接受任意 Docker/Compose 参数。
- 游戏容器非 root、只读根文件系统、drop ALL、no-new-privileges、资源受限且不发布端口；只连该游戏内部网络。
- 健康必须匹配 status=ok、release 与 protocolVersion；失败先恢复旧容器/旧路由，无法恢复进入 recovery_required；不做消息/DB 卷删除。
