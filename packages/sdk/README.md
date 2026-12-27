# @gameplatform/sdk

M3–M5 浏览器/ESM SDK。实现 `docs/GAME_SDK_SPEC.md` 的握手、会话令牌、存档备份、成就、素材解析；M4 增加 `rooms`/`realtime`，M5 在 `PlatformContext.server` 提供 dedicated 的同源 `/game-api` 入口。

```js
const { createGamePlatform } = await import('/api/v1/sdk/browser.js');
const platform = createGamePlatform();
platform.backup.registerAdapter({
  async export(sourceId) { return new Blob([saveBytes]); },
  async restore(sourceId, payload) { applySave(await payload.arrayBuffer()); },
});
const context = await platform.ready();
await platform.achievements.unlock('first-level');
const { backupId } = await platform.backup.create('progress');
await platform.backup.restore('progress', backupId);
```

- 必须从平台播放壳打开：URL 由播放壳附带 `gp_nonce`、`gp_host`（不是密钥）。播放壳经 `gp.sdk.ready` / `gp.host.launch` 回传一次性票据；SDK 交换后把 token 只保存在闭包内存。
- `ready()/getContext()`、`backup.create|list|restore`、`achievements.unlock|list`、`assets.resolve(packageId, relativePath)` 均按游戏声明的 `capabilities` 授权。`close()` 停止定时器并移除消息监听；会话结束由播放壳负责。
- `rooms.create/join/leave/onState` 与 `realtime.send/onMessage` 用于 relay：使用一次性 WS 票据、服务器填写 senderId/seq，断线只在 `reconnectSeconds` 内自动重连；`room.closed` 或连接被替换后停止重试。`onState` 的 `RoomInfo.connection` 是本地视图。
- `context.server` 仅 dedicated 发行提供 `{path:'/game-api', protocolVersion}`；游戏以同源 `/game-api` 调用自身常驻服务，并携带 `X-GP-Client-Release: context.release` 防止旧客户端写入新服务端。
- `backup.create` 先调用 adapter 的 `export(sourceId)` 得到原始 `Blob`，上传用单独的短期 `uploadToken`；`restore` 把服务器返回的原始 `Blob` 交给游戏 adapter，由游戏判断兼容并做原子恢复。
- 构建产物在 `dist/index.js` + `dist/index.d.ts`，根 `pnpm build` 后由 Core 的 `/api/v1/sdk/browser.js` 读取；SDK 不依赖 React/引擎/Docker。
- `packages/sdk/test/sdk.test.mjs` 与 `realtime.test.mjs` 覆盖 origin/source/nonce 校验、令牌只在请求头、adapter 往返、素材解析、WS 认证/ack/重连/room.closed/替换连接；`PlatformContext`、`RoomInfo`、`RoomMessage` 等类型从包入口导出。
