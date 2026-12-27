# `apps/core/src/runtime-origin.ts`

> 作用：运行时游戏 origin 的纯计算：由游戏 slug 与 GAME_SCHEME/GAME_DOMAIN_SUFFIX/GAME_PORT 得出。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `GAME_ID_PATTERN` | L9 |
| `runtimeOrigin(id: string)` | L11 |

## 契约与约束
- 浏览器 origin 是房间、启动票据与 WebSocket 的来源边界；域名后缀不是完整 URL。
- 房间与活动服务共用该函数，避免门户 origin 与游戏 origin 混用。

模块索引：[apps/core/src](./README.md)
