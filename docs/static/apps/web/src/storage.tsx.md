# `apps/web/src/storage.tsx`

> 作用：门户的版本管理（M4 relay / M5 dedicated 活跃版本锁定）、公共素材库、存储与归档管理；同时导出 launchVersion 的会话结果。

- 类型：TypeScript React 组件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `errorText(e:unknown)` | L18 |
| `size(n:number)` | L19 |
| `route(id:string,version:string)` | L20 |
| `launchVersion(game:Game)` | L24 |
| `download(path:string,name:string)` | L30 |
| `Versions({game,onPlay}:{game:Game;onPlay:(launch:LaunchResult & {immersive:boolean})=>void})` | L37 |
| `refresh()` | L40 |
| `action(fn:()=>Promise<unknown>)` | L42 |
| `Assets({admin}:{admin:boolean})` | L70 |
| `refresh()` | L72 |
| `action(fn:()=>Promise<unknown>)` | L74 |
| `StorageAdmin()` | L79 |
| `refresh()` | L81 |

## 契约与约束
- launchVersion 只在 state=available 且 Core 返回 LaunchSession 时成功，供 Player 握手。
- 素材/归档状态保持 M2 文案；backup 类型 StorageBundle 在归档队列里显示为“存档”。

模块索引：[apps/web/src](./README.md)
