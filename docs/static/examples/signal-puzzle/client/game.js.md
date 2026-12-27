# `examples/signal-puzzle/client/game.js`

> 作用：M3 信号灯谜题 HTML5 示例：本地存储存档、SDK 平台备份/恢复、成就解锁与移动可用界面。

- 类型：JavaScript 脚本

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `SAVE_KEY` | L9 |
| `blankLights()` | L20 |
| `flip(index)` | L31 |
| `snapshot()` | L38 |
| `saveLocal()` | L42 |
| `applySave(text)` | L50 |
| `loadLocal()` | L63 |
| `render()` | L76 |
| `reset()` | L85 |
| `platformWin()` | L93 |
| `renderAchievements()` | L106 |
| `connectPlatform()` | L132 |

## 契约与约束
- 存档键 signal-puzzle-save 与 manifest.backup.sources[progress].path 一致；导出原始 JSON Blob。
- 仅在 http(s) 且从播放壳启动时动态加载 /api/v1/sdk/browser.js；失败时继续本地离线可玩。

模块索引：[examples](../../README.md)
