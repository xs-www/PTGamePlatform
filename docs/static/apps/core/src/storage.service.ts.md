# `apps/core/src/storage.service.ts`

> 作用：不可变 SHA-256 热/冷存储服务：Blob 读写校验、NAS 归档/恢复队列、缓存保护与清理。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `hotRoot()` | L20 |
| `digest(data:Buffer)` | L21 |
| `blobPath(root:string,hash:string)` | L22 |
| `exists(path:string)` | L29 |
| `errorText(e:unknown)` | L30 |
| `leaseMs()` | L31 |
| `verifyBlob(root:string,hash:string,bytes:bigint)` | L33 |
| `putBlob(root:string,data:Buffer)` | L38 |
| `checkNas(root:string,expected:string)` | L47 |
| `StorageService` | L56 |
| `walk(path:string)` | L178 |

## 契约与约束
- 所有热/NAS 读写与删除都经 exclusive() 串行；同一 Core 实例独占本机热存储。
- 先校验 Blob/归档清单，再改 DB 状态或删除；NAS 不可用时保留唯一副本并指数退避重试。
- M2 的 release/asset 以及 M3 的 backup StorageBundle 共用队列；备份清单写到 backups/。
- M4 relay 发行禁止版本固定；固定接口对 non-singleplayer 返回 VERSION_LOCKED。

模块索引：[apps/core/src](./README.md)
