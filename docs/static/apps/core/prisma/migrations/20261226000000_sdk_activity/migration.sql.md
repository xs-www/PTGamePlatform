# `apps/core/prisma/migrations/20261226000000_sdk_activity/migration.sql`

> 作用：M3 增量迁移：创建启动票据、SDK 会话、游玩会话/区间/日统计、成就定义/解锁、备份/操作表与索引。

- 类型：SQL 脚本

## 契约与约束
- 只新增表/约束，不修改 M1/M2 已有列；版本回滚需先备份新表数据。
- 外键在用户/游戏/发行/定义间保持归属校验；时间列使用 timestamptz(3)，日表 day 为 DATE。

模块索引：[apps/core/prisma](../../README.md)
