# `packages/cocos-adapter/src`

> Cocos Web Storage 备份适配器：导出/恢复声明的 localStorage 键，不解析游戏玩法。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `index.ts` | Cocos Web Storage 备份 adapter：导出/恢复清单声明的 localStorage 键并校验封套。 | [查看](./index.ts.md) |

## 模块契约

- 只写入清单声明的键；来源或封套版本不匹配时拒绝且不改存储。
- 写入失败时回滚已改键；onRestored 在成功恢复后通知游戏重载内存状态。
