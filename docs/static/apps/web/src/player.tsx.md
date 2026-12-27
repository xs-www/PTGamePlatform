# `apps/web/src/player.tsx`

> 作用：M3 受信播放壳：加载带 gp_nonce/gp_host 的 iframe，验证 SDK 消息并回传一次性启动票据。

- 类型：TypeScript React 组件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `requestId()` | L17 |
| `startHeartbeat(session: LaunchSession, onError: (message: string) => void)` | L21 |
| `beat()` | L23 |
| `end()` | L40 |
| `Player({ game, immersive, session, restore, onExit }: Props)` | L60 |
| `onMessage(event: MessageEvent)` | L79 |

## 契约与约束
- 只接受 iframe.contentWindow、game origin、gp.v1、nonce 全部匹配的 sdk.ready。
- 票据只经 postMessage 发送且发送后立即从 ref 清除；每 30s（可配置）用门户 cookie 心跳。
- 卸载/pagehide 发送结束请求；可选 restore 在 SDK 初始化后请求适配器恢复。

模块索引：[apps/web/src](./README.md)
