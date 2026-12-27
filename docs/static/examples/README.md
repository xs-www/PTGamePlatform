# `examples`

> 接入 M3 SDK 的 HTML5/Cocos 样例、M4 relay 双人井字棋与 M5 dedicated 独立服务示例。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `cocos-signal/creator/assets/scripts/Start.ts` | Cocos Creator 3.8 信号灯示例组件：运行时构建 Canvas UI、本地存档与 SDK 备份/成就接口。 | [查看](./cocos-signal/creator/assets/scripts/Start.ts.md) |
| `signal-duel/client/game.js` | M4 双人联机示例：SDK 大厅创建/加入/离开、邀请码展示、重连状态与房主权威井字棋同步。 | [查看](./signal-duel/client/game.js.md) |
| `signal-duel/client/index.html` | M4 relay 示例入口页：联机大厅、邀请码与共享井字棋盘。 | [查看](./signal-duel/client/index.html.md) |
| `signal-duel/client/style.css` | 源文件：style.css | 本页 |
| `signal-puzzle/client/game.js` | M3 信号灯谜题 HTML5 示例：本地存储存档、SDK 平台备份/恢复、成就解锁与移动可用界面。 | [查看](./signal-puzzle/client/game.js.md) |
| `signal-puzzle/client/index.html` | M3 HTML5 示例入口页：灯阵、状态、平台存档按钮与成就列表。 | [查看](./signal-puzzle/client/index.html.md) |
| `signal-puzzle/client/style.css` | M3 信号灯示例的移动端响应式样式：灯阵、平台存档按钮与成就列表。 | [查看](./signal-puzzle/client/style.css.md) |
| `signal-station/client/game.js` | M5 独立服务示例客户端：SDK 握手、/game-api 状态/增加请求、版本头检查、自动刷新与成就解锁。 | [查看](./signal-station/client/game.js.md) |
| `signal-station/client/index.html` | M5 dedicated 示例入口页：通过同源 /game-api 读取常驻服务、独立数据库计数与持久卷启动次数。 | [查看](./signal-station/client/index.html.md) |
| `signal-station/client/style.css` | 源文件：style.css | 本页 |
| `signal-station/server/Dockerfile` | 源文件：Dockerfile | 本页 |
| `signal-station/server/server.mjs` | M5 dedicated 示例服务：独立 PostgreSQL 计数、持久卷启动计数、发布/协议版本健康标识与同源 API。 | [查看](./signal-station/server/server.mjs.md) |

## 模块契约

- HTML5 示例通过 /api/v1/sdk/browser.js 加载 SDK；直接打开时降级为本地存档。
- Cocos 示例由 Creator CLI 生成真实 Web Mobile 导出；creator/assets/scripts/vendor 为共享包源码副本。
- signal-duel 通过 SDK 房间/实时接口互联；房主权威维护棋盘并用 relay 消息同步，收到版本关闭事件回大厅。
- signal-station 的 client 经 /game-api 调用自身常驻 Node 服务与独立 PostgreSQL；发布时只构建 server/ context 并持久化 /app/data 卷。
