# `scripts/m5-smoke.mjs`

> 作用：M5 隔离 PostgreSQL 集成冒烟：受控构建/部署 dedicated 服务、独立 DB/卷、容器安全、维护期、健康失败回退、升级持久性。

- 类型：Node ES 模块

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `http(base, path, { method = 'GET', headers = {}, body, cookie, timeoutMs = 20000 } = {})` | L47 |
| `expect(response, status)` | L74 |
| `until(fn, timeout = 30000, label = 'state')` | L79 |
| `docker(...args)` | L88 |
| `managed(filter, all = false)` | L92 |
| `inspectContainer(id)` | L100 |
| `stop()` | L106 |
| `start()` | L114 |
| `register(username, admin = false)` | L147 |
| `stationZip(version, mutate = manifest => manifest)` | L155 |
| `publishRaw(cookieValue, zip)` | L167 |
| `playerLaunch(cookieValue, version)` | L173 |
| `serviceFetch(path, options = {})` | L184 |
| `cleanup()` | L188 |

## 契约与约束
- 本机 Core 使用随机隔离 schema，但共用运行中的 deploy-controller 与 Docker daemon；测试游戏 ID 随机，结束后清理其容器/网络/卷/镜像。
- 通过 Caddy 的 /game-api 验证独立服务协议与旧客户端拒绝；直接 inspect Docker 验证非特权、只读根文件系统、无发布端口和受限卷。
- 只清理标记 gameplatform.game=<randomId> 与 gp-game-<randomId> 的资源，不动其他游戏/数据卷。

模块索引：[scripts](./README.md)
