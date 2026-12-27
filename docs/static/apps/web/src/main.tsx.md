# `apps/web/src/main.tsx`

> 作用：React 门户主界面：登录/游戏库/详情/版本/管理视图，并挂载 M3 活动面板、M4/M5 服务标识与播放壳。

- 类型：TypeScript React 组件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `err(e: unknown)` | L62 |
| `shortDuration(seconds: number)` | L63 |
| `modeName(mode: string \| undefined)` | L68 |
| `SignIn({ onUser }: { onUser: (u: User) => void })` | L72 |
| `Admin({ games, onPublished }: { games: Game[]; onPublished: () => void })` | L149 |
| `publish()` | L154 |
| `Health()` | L218 |
| `refresh()` | L221 |
| `Account({ user, onUser }: { user: User; onUser: (u: User) => void })` | L242 |
| `submit(event: React.FormEvent<HTMLFormElement>, path: string)` | L246 |
| `App()` | L286 |
| `refresh()` | L304 |
| `favorite(g: Game)` | L317 |
| `go(v: View)` | L325 |
| `logout()` | L332 |
| `restoreBackup(target: RestoreTarget)` | L342 |

## 契约与约束
- Playing 状态持有启动会话；点击游玩只从 launchVersion 获取 LaunchSession 后进入 Player。
- 详情页在游戏声明 backup/achievements 时显示对应入口；恢复备份用当前详情版本重新启动。
- 联网/独立服务游戏全部入口只使用 active 版本；维护期显示原因，版本面板不提供固定或历史版本启动。

模块索引：[apps/web/src](./README.md)
