# `scripts/m3-smoke.mjs`

> 作用：M3 真实 PostgreSQL HTTP 冒烟：SDK 握手、会话令牌、成就、备份所有权/配额、心跳计费与 Cocos 发行。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `http(base, path, { method = 'GET', headers = {}, body, cookie } = {})` | L38 |
| `expect(response, status)` | L69 |
| `until(fn, timeout = 30000)` | L73 |
| `stop()` | L81 |
| `start()` | L88 |
| `sdk(accessToken, path, options = {})` | L204 |
| `beat(accessToken, id, foreground = true)` | L208 |

## 契约与约束
- 用独立随机 schema、数据目录和 28605 端口启动构建后的 Core；结束清理 schema 与临时数据。
- 验证 ticket origin/重放、备份原字节回读、隐藏暂停、单间隔补记上限与多会话并集不重复。

模块索引：[scripts](./README.md)
