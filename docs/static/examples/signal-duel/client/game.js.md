# `examples/signal-duel/client/game.js`

> 作用：M4 双人联机示例：SDK 大厅创建/加入/离开、邀请码展示、重连状态与房主权威井字棋同步。

- 类型：JavaScript 脚本

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `WINS` | L11 |
| `myMark()` | L59 |
| `otherMark(mark)` | L63 |
| `winningCells()` | L67 |
| `resetBoard()` | L71 |
| `snapshot()` | L78 |
| `renderBoard()` | L82 |
| `renderTurn()` | L95 |
| `renderRoom()` | L118 |
| `renderLobby(message = '')` | L156 |
| `setBusy(value)` | L166 |
| `errorText(error)` | L174 |
| `sendSync()` | L178 |
| `requestSync()` | L188 |
| `applySync(payload)` | L197 |
| `checkWinner(mark)` | L217 |
| `requestMove(index)` | L227 |
| `applyGuestMove(payload)` | L246 |
| `handleMessage(message)` | L256 |
| `handleRoomState(next)` | L267 |
| `createRoom()` | L294 |
| `joinRoom(event)` | L309 |
| `leaveRoom()` | L330 |
| `connectPlatform()` | L369 |

## 契约与约束
- 平台只转发不透明 JSON；房主维护棋盘状态并通过 sync 广播，客方用 move 请求，不信任客方棋盘。
- 断线重连只恢复房间成员与连接，不重放消息；重连后由客方 request-sync 或房主重发 sync 对齐。
- 版本升级会关闭房间；SDK 发出 room.closed 后本示例回到大厅并提示重新启动。

模块索引：[examples](../../README.md)
