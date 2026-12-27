# `apps/web/src/activity.tsx`

> 作用：作品详情的“我的游玩”面板：累计时长、最近游玩、成就与当前玩家的备份列表/恢复入口。

- 类型：TypeScript React 组件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `duration(seconds: number)` | L38 |
| `GameActivity({ game, onRestore }: { game: Game; onRestore: (backup: RestoreTarget) => void })` | L46 |
| `refresh()` | L54 |
| `action(fn: () => Promise<unknown>)` | L72 |

## 契约与约束
- 使用门户 cookie API；备份内容下载与恢复分开，恢复只在 availability=available 时可点。
- 缺少 backup/achievements 能力时隐藏对应区块；时长始终标注为估计值。

模块索引：[apps/web/src](./README.md)
