# `apps/core/src/rooms.service.ts`

> 作用：M4 平台房间控制面：创建/加入/离开、邀请码限流、成员继任、断线期与一次性 WS 票据。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `ALPHABET` | L20 |
| `sha256(value: string)` | L21 |
| `seconds(name: string, fallback: number, minimum: number)` | L23 |
| `wsTicketTtlMs()` | L29 |
| `roomInviteTtlMs()` | L30 |
| `joinAttemptsPerMinute()` | L31 |
| `normalizeInviteCode(value: string)` | L33 |
| `formatInviteCode(value: string)` | L37 |
| `generateInviteCode()` | L42 |
| `ROOM_INCLUDE` | L49 |
| `RoomsService` | L107 |

## 契约与约束
- 房间只绑定 relay 发行的当前活跃版本；加入、连接与重连都重新校验 release.active。
- 邀请码和 WS 票据只存 SHA-256 摘要；明文邀请码仅保留在本进程内存，服务重启会关闭旧房间。
- 成员在有 reconnectSeconds 的重连窗口内保留座位与房主身份；到期后离开并按加入顺序继任或关闭。
- 这是单 Core 的轻量转发控制面：不持久化玩法消息，不承诺强一致帧同步或权威玩法状态。

模块索引：[apps/core/src](./README.md)
