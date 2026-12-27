# `apps/core/src/backup.service.ts`

> 作用：玩家不透明备份服务：声明源校验、短期上传令牌、内容校验落盘与所有权范围查询。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `sha256(value: string)` | L19 |
| `backupUploadTtlMs()` | L20 |
| `backupMaxBytes()` | L24 |
| `BackupService` | L32 |

## 契约与约束
- 备份只绑定当前 SDK 会话的玩家/游戏/发行版本，不接受客户端提交的 owner。
- POST /backups 返回短期 uploadToken；上传成功后立即清空哈希并使令牌失效。
- 原始 bytes 记为不可变 SHA-256 Blob；重用 M2 StorageBundle（kind=backup）参与归档/恢复。

模块索引：[apps/core/src](./README.md)
