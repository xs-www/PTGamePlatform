# `apps/core/src/game.service.ts`

> 作用：游戏发行/版本选择/运行时文件解析与活动摘要聚合（M4 relay 锁定、M5 受控独立服务发布/回退）。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `assetUrl(m:Manifest,path:string)` | L35 |
| `GameService` | L38 |
| `isGreater(next:string,previous:string)` | L276 |
| `parse(v:string)` | L277 |

## 契约与约束
- 发行版本不可覆盖；新 active 版本必须 SemVer 递增，切换和成就定义同步在同一事务。
- M5 接受 singleplayer、relay 或 dedicated；联网/独立服务只能启动 active、不能固定历史版本。
- dedicated 先构建镜像，再进入维护期由部署控制器健康验证后事务切换；失败保持旧版本或 recovery_required。
- 同一游戏已有发行后模式不可变更；relay 升版会在发布事务内关闭旧房间/旧游玩会话并撤销 SDK 令牌。
- 运行时文件读取受 safePath 与 release 归属限制；launch 在可用后创建活动会话。

模块索引：[apps/core/src](./README.md)
