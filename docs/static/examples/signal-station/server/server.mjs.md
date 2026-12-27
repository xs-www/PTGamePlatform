# `examples/signal-station/server/server.mjs`

> 作用：M5 dedicated 示例服务：独立 PostgreSQL 计数、持久卷启动计数、发布/协议版本健康标识与同源 API。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `PORT` | L14 |
| `RELEASE` | L15 |
| `PROTOCOL_VERSION` | L16 |
| `DATABASE_URL` | L17 |
| `DATA_DIR` | L18 |
| `bootCount()` | L28 |
| `initializeDatabase()` | L40 |
| `state()` | L60 |
| `respond(res, status, body)` | L71 |
| `handler(req, res)` | L82 |
| `stop()` | L110 |

## 契约与约束
- 只监听容器端口 PORT（平台以非 root、只读根文件系统运行）；读取平台注入的 GAME_RELEASE/GAME_PROTOCOL_VERSION/DATABASE_URL。
- /healthz 必须同时返回 status=ok、release、protocolVersion；平台确认后才切流量。
- 数据保存在独立 PostgreSQL；/app/data 仅用于展示重启/升级仍保留的卷计数；不接触平台核心数据库。

模块索引：[examples](../../README.md)
