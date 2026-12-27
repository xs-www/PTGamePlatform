# `apps/core/prisma/migrations/20261227010000_dedicated_services/migration.sql`

> 作用：M5 增量迁移：为游戏增加维护期字段并创建 deployments 表、索引与单游戏活跃部署唯一约束。

- 类型：SQL 脚本

## 契约与约束
- 只新增列/表/约束，不改 M1–M4 旧数据；维护期字段对旧发行默认 false。
- deployments 每个 release 至多一条，且同一 game 最多一条 status=active 的部署。

模块索引：[apps/core/prisma](../../README.md)
