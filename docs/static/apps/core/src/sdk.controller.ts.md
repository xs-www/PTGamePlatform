# `apps/core/src/sdk.controller.ts`

> 作用：M3 SDK HTTP 入口：票据兑换、心跳/结束、成就以及 SDK 浏览器 bundle 输出。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `SdkController` | L18 |

## 契约与约束
- exchange 从 Origin 头校验票据的目的 origin；心跳/结束同时支持门户 cookie 与 SDK Bearer。
- sdk/browser.js 与 sdk/cocos.js 每次从构建产物读取并 no-store 返回。

模块索引：[apps/core/src](./README.md)
