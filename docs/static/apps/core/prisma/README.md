# `apps/core/prisma`

> PostgreSQL 数据契约与版本化迁移（M3 新增 9 张表；M4 新增 4 张房间/票据表；M5 新增 deployments 与 games 维护列）。

## 文件索引

| 文件 | 职责 | 文档 |
| --- | --- | --- |
| `migrations/20261226000000_sdk_activity/migration.sql` | M3 增量迁移：创建启动票据、SDK 会话、游玩会话/区间/日统计、成就定义/解锁、备份/操作表与索引。 | [查看](./migrations/20261226000000_sdk_activity/migration.sql.md) |
| `migrations/20261227000000_relay_rooms/migration.sql` | M4 增量迁移：创建房间、邀请码、房间成员与一次性实时连接票据表及索引。 | [查看](./migrations/20261227000000_relay_rooms/migration.sql.md) |
| `migrations/20261227010000_dedicated_services/migration.sql` | M5 增量迁移：为游戏增加维护期字段并创建 deployments 表、索引与单游戏活跃部署唯一约束。 | [查看](./migrations/20261227010000_dedicated_services/migration.sql.md) |
| `schema.prisma` | GamePlatform PostgreSQL 数据契约（M1 身份/发行、M2 不可变存储、M3 会话/时长/成就/备份、M4 房间/中转、M5 独立服务部署）。 | [查看](./schema.prisma.md) |

## 模块契约

- 版本、Blob、素材与备份都是不可变对象；删除约束优先于级联。
- SDK 会话绑定 PlaySession；启动票据绑定目的 origin 且只能兑换一次。
- 时长统计按用户/游戏取区间并集，日表以 UTC 日期拆分。
- Room 绑定 gameId+releaseId；邀请码与实时票据只存摘要，成员保留 leftAt 历史与重连窗口。
- Deployment 每个 release 至多一条；status=active 的每游戏唯一；Game.maintenance 在 dedicated 发布/恢复期间阻断启动。
