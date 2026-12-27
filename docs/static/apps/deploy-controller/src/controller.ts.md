# `apps/deploy-controller/src/controller.ts`

> 作用：M5 受控 Docker 部署器：固定镜像构建、独立网络/卷/PostgreSQL、受限游戏容器、健康检查、回退与路由状态。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `sleep(milliseconds: number)` | L22 |
| `errorText(error: unknown)` | L23 |
| `statusCode(error: unknown)` | L24 |
| `Deployer` | L74 |
| `consumeBuild(stream: NodeJS.ReadableStream)` | L501 |
| `line(text: string)` | L506 |

## 契约与约束
- 只操作带 gameplatform.managed=true 标签的容器/网络/卷；容器名、端口、镜像、卷全部从固定模板与 releaseId 生成。
- 游戏容器强制非 root、只读根文件系统、drop ALL capabilities、no-new-privileges、无端口发布/宿主 bind/设备；
  独立内部网络只允许游戏服务与独立 PostgreSQL/控制器互通。
- 健康响应必须同时匹配 status=ok、release 与 protocolVersion；新版本失败时优先恢复旧容器并保留旧路由。
- 持久卷与 DB 容器不随游戏 release 创建/删除；数据卷命名稳定，回退只切回已通过健康检查的旧服务。

模块索引：[apps/deploy-controller/src](./README.md)
