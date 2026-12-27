# `apps/core/src/game.controller.ts`

> 作用：游戏库、发行上传、版本下载与运行时文件 HTTP 入口（M1–M4）。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `GameController` | L20 |

## 契约与约束
- 运行时文件只按受检 Host 与受检相对路径返回；CSP frame-ancestors 只允许门户 origin。
- launch 将当前登录用户传给 GameService 创建 PlaySession 与一次性启动票据。
- Cocos 发行单独放宽 script-src 'unsafe-eval' 以运行 SystemJS；HTML5 不放开。
- 运行时 CSP 的 connect-src 仅增加同 host 的 ws:// 与 wss://，供 M4 联机 WebSocket 使用。

模块索引：[apps/core/src](./README.md)
