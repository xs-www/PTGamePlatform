# `examples/signal-station/client/game.js`

> 作用：M5 独立服务示例客户端：SDK 握手、/game-api 状态/增加请求、版本头检查、自动刷新与成就解锁。

- 类型：JavaScript 脚本

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `message(text)` | L23 |
| `callService(path, method = 'GET')` | L28 |
| `renderState(value)` | L49 |
| `refresh()` | L58 |
| `increment()` | L67 |
| `renderAchievement()` | L91 |
| `connectPlatform()` | L103 |

## 契约与约束
- 只通过 context.server.path（默认 /game-api）访问常驻服务；请求携带 X-GP-Client-Release 以便平台拒绝旧客户端。
- 服务不可用或版本变化时不伪造计数；错误明确显示，成就仅通过 SDK 解锁。

模块索引：[examples](../../README.md)
