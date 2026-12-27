# `packages/sdk/src/index.ts`

> 作用：浏览器/ESM 游戏 SDK：跨源握手、内存会话令牌、备份 adapter、成就、素材 URL 与 M4 房间/实时转发。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `PROTOCOL` | L12 |
| `SDK_VERSION` | L13 |
| `GamePlatformError` | L134 |
| `isEnvelope(value: unknown)` | L149 |
| `errorDetails(error: unknown)` | L161 |
| `resolveAssetUrl(origin: string, context: PlatformContext, packageId: string, relativePath: string)` | L166 |
| `createGamePlatform(options: GamePlatformOptions = {})` | L185 |
| `urlFor(path: string)` | L240 |
| `post(type: string, payload: unknown, requestId = randomId())` | L241 |
| `failReady(error: unknown)` | L245 |
| `clearReadyLoop()` | L252 |
| `ensureReady()` | L291 |
| `sendHeartbeat()` | L296 |
| `startHeartbeat(intervalMs: number)` | L306 |
| `exchange(payload: { ticket?: unknown; sessionId?: unknown })` | L311 |
| `restoreFromHost(requestId: string, payload: unknown)` | L352 |
| `onMessage(event: MessageEvent)` | L365 |
| `sendReady()` | L397 |
| `requireCapability(ctx: PlatformContext, capability: string)` | L408 |
| `emitRoom(next: RoomInfo)` | L414 |
| `clearReconnectTimer()` | L424 |
| `rejectPendingAcks(error: GamePlatformError)` | L428 |
| `isTerminalReconnectError(error: unknown)` | L435 |
| `markRoomClosed(reason: string, message: string)` | L441 |
| `handleRoomMessage(value: unknown)` | L458 |
| `resolveAck(requestId: unknown)` | L489 |
| `rejectAck(requestId: unknown, value: unknown)` | L497 |
| `websocketUrl()` | L512 |
| `scheduleReconnect()` | L517 |
| `handleSocketClosed()` | L531 |
| `finish(outcome: { value: RoomInfo } \| { error: unknown })` | L568 |
| `ensureConnection(roomId: string)` | L649 |
| `attemptReconnect()` | L657 |

## 契约与约束
- ready 只处理来自 window.parent、预期门户 origin 且 nonce 匹配的 gp.v1 消息。
- 启动票据由 gp.host.launch 送达并只用于换取内存 token；token 不进 URL 或持久存储。
- backup.create 先调用 adapter.export 得到 Blob，再以短期 uploadToken 上传原始字节。
- rooms.create/join 后用同一 token 换取一次性 WS 票据；断线仅在房间重连窗口内自动重连，不重放消息。
- 服务器填入的 senderId/seq/sentAt 是只读事实；客户端只发送 type/payload，不提交成员身份。

模块索引：[packages/sdk/src](./README.md)
