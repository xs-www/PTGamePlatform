# `apps/core/prisma/schema.prisma`

> 作用：GamePlatform PostgreSQL 数据契约（M1 身份/发行、M2 不可变存储、M3 会话/时长/成就/备份、M4 房间/中转、M5 独立服务部署）。

- 类型：PRISMA 文件

## 契约与约束
- LaunchTicket 只存票据摘要；SdkSession 只存令牌摘要并绑定 PlaySession。
- PlaytimeDaily 以 (user,game,day) 为主键；UserAchievement 主键为 (user,game,achievement)。
- Backup 按 ownerUserId+gameId 过滤，只有 state=ready 且有 blobHash 的备份可读取原字节。
- Room 绑定 gameId+releaseId；RoomMember 的记录在离开后保留，leftAt 表示历史成员关系。
- RoomInvite/RealtimeTicket 只存摘要；票据过期、已用、房间关闭或发行失效均不可再用。
- Deployment 每个发行至多一条；状态 active 时通过局部唯一索引保证每游戏只有一个活跃服务。

模块索引：[apps/core/prisma](./README.md)
