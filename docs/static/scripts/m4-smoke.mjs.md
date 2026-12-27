# `scripts/m4-smoke.mjs`

> 作用：M4 隔离 PostgreSQL 冒烟：relay 房间/邀请码限流、超员、WS 转发/限速、断线重连与升版失效。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `http(base, path, { method = 'GET', headers = {}, body, cookie } = {})` | L46 |
| `expect(response, status)` | L78 |
| `sdk(token, path, options = {})` | L82 |
| `until(fn, timeout = 30000, label = 'state')` | L87 |
| `stop()` | L96 |
| `start()` | L107 |
| `register(username, admin = false)` | L145 |
| `releaseZip(version)` | L153 |
| `publish(adminCookie, zip)` | L165 |
| `launch(cookieValue, version)` | L174 |
| `exchange(launchResult)` | L182 |
| `connectSocket(ticket, { origin = gameOrigin } = {})` | L189 |
| `sendRaw(client, requestId, type, payload, extra = {})` | L231 |
| `latestState(client)` | L240 |

## 契约与约束
- 使用独立 schema、临时热目录、28606 端口与改写过的 signal-duel 临时 ZIP（短重连/小消息额度）。
- 覆盖旧启动票据/旧 SDK 令牌/旧 WS 票据在升版后被拒绝，跨房间/非成员无法读取或发送。
- 仅清理本脚本创建的临时 schema 与 .data 目录；不触碰 public schema 或运行中的 Compose。

模块索引：[scripts](./README.md)
