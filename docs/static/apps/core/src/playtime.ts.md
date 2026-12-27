# `apps/core/src/playtime.ts`

> 作用：游玩时长纯计算：合并重叠/相邻区间、累计秒数并按 UTC 日拆账。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `mergeWindows(windows: readonly TimeWindow[])` | L15 |
| `totalSeconds(windows: readonly TimeWindow[])` | L29 |
| `dailySeconds(windows: readonly TimeWindow[])` | L38 |

## 契约与约束
- 输入窗口先合并再求和，单用户多会话重叠不会被重复计时。
- dailySeconds 在 UTC 午夜切分后再向下取整；调用方负责仅写入服务器确认的窗口。

模块索引：[apps/core/src](./README.md)
