# `apps/core/src/room.controller.ts`

> 作用：M4 房间 HTTP 入口：游戏 Bearer 会话的房间创建/加入/离开/查询与一次性 WS 票据。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `RoomController` | L18 |

## 契约与约束
- 所有入口要求 SDK Bearer 与属于该游戏运行 origin 的 Origin 头；不接受门户 cookie 管理房间。
- 加入只接收邀请码，不暴露房间枚举；成员操作后同步广播 room.state 或关闭连接。

模块索引：[apps/core/src](./README.md)
