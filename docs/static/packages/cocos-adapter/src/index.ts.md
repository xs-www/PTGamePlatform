# `packages/cocos-adapter/src/index.ts`

> 作用：Cocos Web Storage 备份 adapter：导出/恢复清单声明的 localStorage 键并校验封套。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `CocosBackupError` | L22 |
| `FORMAT` | L29 |
| `keysFor(options: CocosLocalStorageBackupOptions, sourceId: string)` | L39 |
| `createCocosLocalStorageBackupAdapter(options: CocosLocalStorageBackupOptions)` | L51 |
| `registerCocosLocalStorageBackup(platform: Pick<GamePlatform, 'backup'>, options: CocosLocalStorageBackupOptions)` | L115 |

## 契约与约束
- 只快照/写入 options.keys[sourceId] 的键；封套来源、版本或键结构不匹配即拒绝。
- 同步写入失败时按内存快照回滚；成功后调用 onRestored 让游戏重载内存状态。

模块索引：[packages/cocos-adapter/src](./README.md)
