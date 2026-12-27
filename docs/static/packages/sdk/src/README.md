# `packages/sdk/src`

> 浏览器/ESM 游戏 SDK：跨源握手、内存令牌、备份 adapter、成就、素材 URL 与 M4 房间/实时转发。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `index.ts` | 浏览器/ESM 游戏 SDK：跨源握手、内存会话令牌、备份 adapter、成就、素材 URL 与 M4 房间/实时转发。 | [查看](./index.ts.md) |

## 模块契约

- 仅接受来自 window.parent、预期门户 origin 且 nonce 匹配的 gp.v1 消息。
- 启动票据只在 postMessage 中传递；会话令牌不写 URL、localStorage 或日志。
- backup.create 先用 uploadToken 上传 Blob；restore 把原始 Blob 交给游戏 adapter。
- rooms.create/join 后以一次性票据连接 WS；断线仅在 reconnectSeconds 内重连，不重放消息，收到 room.closed 后停止。
