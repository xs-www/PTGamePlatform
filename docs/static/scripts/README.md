# `scripts`

> 示例包构建与 M1–M5 HTTP/WS/Docker 端到端冒烟脚本。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `build-cocos-example.ps1` | 同步 SDK/adapter 源码到 Cocos 资产并调用 Cocos Creator 3.8.8 CLI 生成真实 Web Mobile 导出。 | [查看](./build-cocos-example.ps1.md) |
| `build-example.ps1` | 把单机 HTML5、Cocos、M4 relay 与 M5 dedicated 示例打成 dist/*.zip（含各自声明的 client/server 等顶层目录）。 | [查看](./build-example.ps1.md) |
| `m1-smoke.mjs` | M1 真实 PostgreSQL HTTP 冒烟：随机 schema、迁移、账号、发布、收藏、运行时隔离与登出撤销。 | [查看](./m1-smoke.mjs.md) |
| `m2-smoke.mjs` | M2 真实 PostgreSQL HTTP 冒烟：离线发布、重启恢复、NAS 归档、多用户固定、清理与运行时素材。 | [查看](./m2-smoke.mjs.md) |
| `m3-smoke.mjs` | M3 真实 PostgreSQL HTTP 冒烟：SDK 握手、会话令牌、成就、备份所有权/配额、心跳计费与 Cocos 发行。 | [查看](./m3-smoke.mjs.md) |
| `m4-smoke.mjs` | M4 隔离 PostgreSQL 冒烟：relay 房间/邀请码限流、超员、WS 转发/限速、断线重连与升版失效。 | [查看](./m4-smoke.mjs.md) |
| `m5-smoke.mjs` | M5 隔离 PostgreSQL 集成冒烟：受控构建/部署 dedicated 服务、独立 DB/卷、容器安全、维护期、健康失败回退、升级持久性。 | [查看](./m5-smoke.mjs.md) |

## 模块契约

- 示例 ZIP 只用 POSIX 路径；脚本生成的 ZIP 位于被忽略的 dist/。
- 冒烟脚本使用随机隔离 PostgreSQL schema、临时数据目录并在结束时清理。
