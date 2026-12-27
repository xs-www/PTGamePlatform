# `apps/core/src/activity.service.ts`

> 作用：M3–M5 游戏会话与活动服务：启动票据兑换、SDK 令牌、心跳计时、成就解锁、摘要与 dedicated 上下文。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `sha256(value: string)` | L20 |
| `envSeconds(name: string, fallback: number, minimum: number)` | L21 |
| `heartbeatIntervalMs()` | L26 |
| `sdkSessionTtlMs()` | L27 |
| `launchTicketTtlMs()` | L28 |
| `ActivityService` | L66 |

## 契约与约束
- 票据与 SDK 令牌仅存 SHA-256 哈希；票据绑定 PlaySession + purposeOrigin 且单次兑换。
- 心跳串行执行；只有前后台状态都为前台才计入区间，单次间隔最多补记一个心跳周期。
- 计时按用户/游戏区间并集写入 UTC 日表，多个会话重叠不重复累计。
- M4 relay 的 exchange/authenticate 要求发行仍是 active；升版事务可终止旧版本会话并撤销其 SDK 令牌。

模块索引：[apps/core/src](./README.md)
