# `apps/web/src`

> React 门户：游戏库、版本/存储/素材管理，以及 M3 播放壳/活动/备份和 M4 联机版本锁定界面。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `activity.tsx` | 作品详情的“我的游玩”面板：累计时长、最近游玩、成就与当前玩家的备份列表/恢复入口。 | [查看](./activity.tsx.md) |
| `main.tsx` | React 门户主界面：登录/游戏库/详情/版本/管理视图，并挂载 M3 活动面板、M4/M5 服务标识与播放壳。 | [查看](./main.tsx.md) |
| `player.tsx` | M3 受信播放壳：加载带 gp_nonce/gp_host 的 iframe，验证 SDK 消息并回传一次性启动票据。 | [查看](./player.tsx.md) |
| `storage.tsx` | 门户的版本管理（M4 relay / M5 dedicated 活跃版本锁定）、公共素材库、存储与归档管理；同时导出 launchVersion 的会话结果。 | [查看](./storage.tsx.md) |
| `style.css` | 门户与 M3 活动/备份界面的响应式样式（深色游戏库风格，含移动端断点）。 | [查看](./style.css.md) |

## 模块契约

- 播放壳只把 gp_nonce 与 gp_host 放入 iframe URL；启动票据在验证来源后经 postMessage 传递。
- 游戏会话令牌只保存在 SDK 闭包内；门户会话 cookie 不发送到游戏 origin。
- 缺少 manifest 能力时不显示备份/成就入口，时长入口如实显示估计值。
- relay 版本面板不提供固定按钮，只允许启动 active 版本；详情页标注联机与重连窗口。
