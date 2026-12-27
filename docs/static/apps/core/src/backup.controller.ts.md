# `apps/core/src/backup.controller.ts`

> 作用：备份 REST 入口：SDK Bearer 路由与门户 cookie 路由并列，输出原始字节或备份列表。

- 类型：TypeScript 源文件

## 关键符号

| 符号 | 位置 |
| --- | --- |
| `BackupController` | L17 |

## 契约与约束
- SDK 列表/下载从令牌派生 gameId 与玩家；门户路由要求登录并用 owner_user_id 过滤。
- 上传路由只接受 Authorization: Bearer 的短期 uploadToken，不做 cookie 鉴权。

模块索引：[apps/core/src](./README.md)
