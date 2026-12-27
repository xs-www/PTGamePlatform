# `apps/core/src/realtime.service.ts`

> 作用：M4 WebSocket 网关：一次性连接票据认证、成员级广播、消息序号/限额、断线重连提醒与版本失效。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `WS_PROTOCOL` | L19 |
| `WS_PATH` | L20 |
| `MAX_FRAME_BYTES` | L21 |
| `ms(name: string, fallback: number, minimum: number)` | L22 |
| `failure(error: unknown)` | L49 |
| `memberKey(roomId: string, userId: string)` | L64 |
| `RealtimeService` | L69 |

## 契约与约束
- WS 首帧只接受 gp.v1/auth 的一次性票据；认证前不加入房间，也不信任 Origin 以外的任何客户端字段。
- 服务器始终重写 senderId/seq/sentAt；消息不落库、不重放，客户端需在重连后自行同步游戏状态。
- 房间若因版本升级关闭，立即发送 room.closed(reason=RELEASE_CHANGED) 并断开连接；每条消息仍复核 DB。
- 每个房间/用户只保留一条有效连接；重复连接替换旧连接，重连窗口内座位与房主身份保留。

模块索引：[apps/core/src](./README.md)
