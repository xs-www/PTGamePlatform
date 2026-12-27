# `apps/core/prisma/migrations/20261227000000_relay_rooms/migration.sql`

> 作用：M4 增量迁移：创建房间、邀请码、房间成员与一次性实时连接票据表及索引。

- 类型：SQL 脚本

## 契约与约束
- 只新增表/约束，不修改 M1–M3 已有列或数据。
- Room 绑定 game_id/release_id/owner；邀请码与实时票据只保存 SHA-256 摘要。

模块索引：[apps/core/prisma](../../README.md)
