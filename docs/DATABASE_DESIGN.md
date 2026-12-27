# 平台数据库逻辑设计

版本 0.1。以下为 PostgreSQL 逻辑模型，不是已实施 DDL。ID 默认 UUID，时间 timestamptz UTC，字节 bigint，事件状态明确枚举；迁移通过 Prisma 维护，必要的 partial index/锁使用 SQL migration。

## 1. Identity

| 表 | 关键字段 / 约束 |
|---|---|
| users | id PK, display_name, role (admin/player), status, created_at |
| local_credentials | user_id PK FK, username_normalized UNIQUE, password_hash, changed_at |
| user_identities | id PK, user_id FK, issuer, subject, UNIQUE(issuer, subject), UNIQUE(user_id, issuer)；本地凭据独立，外部账号不按邮箱自动合并 |
| auth_sessions | id PK, user_id FK, token_hash UNIQUE, expires_at, revoked_at |
| registration_invites | id PK, code_hash UNIQUE, expiry, max_uses, uses（可选） |

账号绑定需已有本地会话重新验证及成功外部登录，事务内确认外部 subject 尚未绑定其他用户。解绑不能移除最后一种可用登录方式；暂不支持自动融合两个已分别建立平台用户的历史数据，需后续专门合并方案。管理员通过初始化命令一次性创建。

## 2. 游戏与发行

| 表 | 关键字段 / 约束 |
|---|---|
| games | id PK（slug UNIQUE）、title、description、mode、status、active_release_id 可空、created_at；mode 在已有版本后不可直接改变 |
| categories/tags | id PK、name UNIQUE |
| game_tags/game_categories | (game_id, tag/category_id) 复合 PK |
| releases | id PK、game_id FK、version、immutable_manifest、manifest_hash、status、created_at、published_at、server_image_digest；UNIQUE(game_id, version) |
| player_game_preferences | (user_id,game_id) PK、selected_release_id nullable（NULL=latest）、pin_state、updated_at |
| favorites | (user_id,game_id) PK、created_at |
| deployments | id PK、game_id FK、release_id UNIQUE FK、status、image_tag、image_digest、container_name/container_id、upstream_host/upstream_port、protocol_version、health_at、last_error、created_at、updated_at、activated_at、stopped_at；同游戏最多一个 status=active 的局部唯一索引；games.maintenance/maintenance_reason 标记发布/恢复维护期 |
| release_files | (release_id,relative_path) PK、blob_hash FK、mime |

用复合 FK `(game_id, active_release_id)` 指向 releases 的 `(game_id,id)` 唯一键，避免跨游戏指针；只有 validated、materialized 的发布可激活。固定版本也使用复合 FK，只允许 singleplayer，Core 与数据库约束/事务共同保护。dedicated 只允许一条 live deployment（按 game_id 冗余并验证 FK，partial unique index）；候选不得公开路由。immutable manifest/file rows 发布后不改，仅变状态。

## 3. 文件与素材

| 表 | 字段 |
|---|---|
| blobs | sha256 PK（64 hex）、bytes、created_at、local_state、nas_state、last_access_at；校验 size>=0 |
| asset_packages | id PK、slug UNIQUE、title、description |
| asset_versions | id PK、package_id FK、version、manifest、status；UNIQUE(package_id,version) |
| asset_files | (asset_version_id,path) PK、blob_hash、mime |
| release_assets | (release_id,asset_version_id) PK |
| asset_package_tags/categories | 关联表复合 PK |
| materializations | release_id PK、state、last_access_at、last_verified_at |
| cache_leases | id PK、release_id FK、session_id 可空、purpose、expires_at |

引用计数可维护为缓存但以真实 FK、活跃指针、固定及未过期租约为准。回收 job 必须锁定待删对象并检查所有引用；写入后先创建元数据再发布指针。NAS 与 local 是物理位置状态，不是两份逻辑发行记录。每个 release 只保留一份 materialization。

## 4. 存档备份

| 表 | 字段 |
|---|---|
| backups | id PK、game_id FK、release_id FK、owner_kind(player/world)、owner_user_id nullable、source_id、blob_hash FK nullable（pending）、bytes、state(pending/ready/archived/failed)、created_at、pinned、notes |
| backup_operations | id PK、backup_id FK、type(create/archive/restore)、requester_id、job_id、result、created_at |

玩家 owner_user_id 必填；world 必须空且管理员/该游戏服务端授权；通过 scope 与游戏所有权过滤。release 复合 FK 保证版本归属。禁止存储平台理解的存档槽位、JSON schema、游戏业务字段；只保留不透明 blob。删除和恢复均审计。

## 5. 游玩与社交

| 表 | 字段 |
|---|---|
| play_sessions | id PK、user_id、game_id、release_id、started_at、last_heartbeat、ended_at、foreground、credited_seconds、state |
| playtime_daily | (user_id,game_id,date) PK、seconds；由有效会话区间合并，重复心跳幂等 |
| playtime_intervals | session_id、window_start、window_end，唯一窗口键；合并同玩家/游戏重叠时段防止多端重复计时 |
| achievement_definitions | (game_id,stable_id) PK、title、introduced_release、status |
| user_achievements | (user_id,game_id,stable_id) PK、unlocked_at、release_id |
| rooms | id PK、game_id、release_id、owner_id、state、max_players、reconnect_seconds、max_message_bytes、messages_per_second、stage、created_at、closed_at、closed_reason |
| room_invites | id PK、room_id、code_hash UNIQUE、expires_at、created_at |
| room_members | (room_id,user_id) PK、joined_at、left_at、last_seen_at、reconnect_until、role |
| realtime_tickets | id PK、room_id FK、sdk_session_id FK、ticket_hash UNIQUE、expires_at、consumed_at、created_at |
| friendships（后续） | (user_low,user_high) PK、requester_id、status、created_at；有序 pair，禁止自己加自己 |

Redis 运行房间连接态/速率/临时消息，不永久保存玩法消息。DB 保存房间和成员的必要摘要；Redis 重启关闭或重建房间，不能假装恢复游戏状态。M4 的首个单 Core 实现把在线连接、消息序号和速率窗口放在进程内存（尚未把房间瞬时态迁到 Redis）；服务启动时会关闭上次遗留的开放房间，不重放历史消息。成就定义跨发行稳定，退役不删除既有解锁记录。

## 6. 任务及审计

| 表 | 字段 |
|---|---|
| jobs | id PK、type、target_id、state、idempotency_key UNIQUE、attempt、next_run_at、lease_until、worker_id、last_error、created_at |
| job_events | id PK、job_id、phase、message、created_at |
| audit_logs | id PK、actor_id、action、target_kind、target_id、request_id、result、created_at |
| service_credentials | id PK、game_id、scopes、key_hash、expires_at、revoked_at |

M5 首期已实现 `deployments` 与 `games.maintenance` 字段；`service_credentials` 仍为后续能力，游戏服务尚未通过平台私有 scopes 凭据调用 Core/SDK 校验。

DB 任务可用 `FOR UPDATE SKIP LOCKED` 领取、租约续期、幂等提交；发布状态变更和归档入队同事务。跨 DB/文件系统/Docker 无单一全局事务，通过状态机与对账补偿。不要将上传文件、备份内容、私钥、明文密码写入 job_events。

关键索引：games(status)、releases(game_id,status)、preferences(selected_release_id)、jobs(state,next_run_at)、cache_leases(release_id,expires_at)、backups(owner_user_id,game_id,created_at DESC)、sessions(user_id,game_id,started_at DESC)、audit(target_kind,target_id,created_at)。搜索首版简单 ILIKE/标签索引，中文分词与 pg_trgm 后续按实际需求测试。删除优先软删，不 cascade 删除历史发布、备份及审计。

## 7. 验收

测试跨游戏 FK、重复发布、两个管理员并发激活、账号绑定冲突、重复成就/时长心跳、不透明备份权限、NAS 离线任务重启、多人固定同版本、回收与启动竞争。游戏独立数据库不在此 schema 内，不授予平台 DB 凭据。
