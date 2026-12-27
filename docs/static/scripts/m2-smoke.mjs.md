# `scripts/m2-smoke.mjs`

> 作用：M2 真实 PostgreSQL HTTP 冒烟：离线发布、重启恢复、NAS 归档、多用户固定、清理与运行时素材。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `http(path,options={})` | L25 |
| `get(path,c)` | L31 |
| `post(path,body,c)` | L32 |
| `upload(path,body,c)` | L33 |
| `expect(r,status)` | L34 |
| `until(fn,timeout=30000)` | L35 |
| `stop()` | L36 |
| `start()` | L37 |
| `stats()` | L62 |

模块索引：[scripts](./README.md)
