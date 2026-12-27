-- @static-doc
-- 作用：M3 增量迁移：创建启动票据、SDK 会话、游玩会话/区间/日统计、成就定义/解锁、备份/操作表与索引。
--
-- ## 契约与约束
-- - 只新增表/约束，不修改 M1/M2 已有列；版本回滚需先备份新表数据。
-- - 外键在用户/游戏/发行/定义间保持归属校验；时间列使用 timestamptz(3)，日表 day 为 DATE。
-- @end-static-doc

-- CreateTable
CREATE TABLE "play_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "release_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_heartbeat" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "foreground" BOOLEAN NOT NULL DEFAULT true,
    "credited_seconds" INTEGER NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'active',

    CONSTRAINT "play_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "launch_tickets" (
    "id" UUID NOT NULL,
    "ticket_hash" VARCHAR(64) NOT NULL,
    "play_session_id" UUID NOT NULL,
    "purpose_origin" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "launch_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sdk_sessions" (
    "id" UUID NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "play_session_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "last_used_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sdk_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "playtime_intervals" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "window_start" TIMESTAMPTZ(3) NOT NULL,
    "window_end" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "playtime_intervals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "playtime_daily" (
    "user_id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "day" DATE NOT NULL,
    "seconds" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "playtime_daily_pkey" PRIMARY KEY ("user_id","game_id","day")
);

-- CreateTable
CREATE TABLE "achievement_definitions" (
    "game_id" VARCHAR(48) NOT NULL,
    "stable_id" VARCHAR(48) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "introduced_release" VARCHAR(128) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',

    CONSTRAINT "achievement_definitions_pkey" PRIMARY KEY ("game_id","stable_id")
);

-- CreateTable
CREATE TABLE "user_achievements" (
    "user_id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "achievement_id" VARCHAR(48) NOT NULL,
    "release_id" UUID NOT NULL,
    "unlocked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_achievements_pkey" PRIMARY KEY ("user_id","game_id","achievement_id")
);

-- CreateTable
CREATE TABLE "backups" (
    "id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "release_id" UUID NOT NULL,
    "owner_kind" TEXT NOT NULL DEFAULT 'player',
    "owner_user_id" UUID,
    "source_id" VARCHAR(48) NOT NULL,
    "blob_hash" VARCHAR(64),
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "upload_token_hash" VARCHAR(64),
    "upload_expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMPTZ(3),

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_operations" (
    "id" UUID NOT NULL,
    "backup_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "requester_id" UUID NOT NULL,
    "result" TEXT NOT NULL DEFAULT 'ok',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "play_sessions_user_id_game_id_started_at_idx" ON "play_sessions"("user_id", "game_id", "started_at");

-- CreateIndex
CREATE INDEX "play_sessions_last_heartbeat_idx" ON "play_sessions"("last_heartbeat");

-- CreateIndex
CREATE UNIQUE INDEX "launch_tickets_ticket_hash_key" ON "launch_tickets"("ticket_hash");

-- CreateIndex
CREATE INDEX "launch_tickets_play_session_id_idx" ON "launch_tickets"("play_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "sdk_sessions_token_hash_key" ON "sdk_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sdk_sessions_play_session_id_idx" ON "sdk_sessions"("play_session_id");

-- CreateIndex
CREATE INDEX "playtime_intervals_user_id_game_id_window_start_window_end_idx" ON "playtime_intervals"("user_id", "game_id", "window_start", "window_end");

-- CreateIndex
CREATE UNIQUE INDEX "playtime_intervals_session_id_window_start_key" ON "playtime_intervals"("session_id", "window_start");

-- CreateIndex
CREATE INDEX "playtime_daily_user_id_day_idx" ON "playtime_daily"("user_id", "day");

-- CreateIndex
CREATE INDEX "user_achievements_release_id_idx" ON "user_achievements"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "backups_upload_token_hash_key" ON "backups"("upload_token_hash");

-- CreateIndex
CREATE INDEX "backups_owner_user_id_game_id_created_at_idx" ON "backups"("owner_user_id", "game_id", "created_at");

-- CreateIndex
CREATE INDEX "backup_operations_backup_id_created_at_idx" ON "backup_operations"("backup_id", "created_at");

-- AddForeignKey
ALTER TABLE "play_sessions" ADD CONSTRAINT "play_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "play_sessions" ADD CONSTRAINT "play_sessions_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "play_sessions" ADD CONSTRAINT "play_sessions_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "launch_tickets" ADD CONSTRAINT "launch_tickets_play_session_id_fkey" FOREIGN KEY ("play_session_id") REFERENCES "play_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sdk_sessions" ADD CONSTRAINT "sdk_sessions_play_session_id_fkey" FOREIGN KEY ("play_session_id") REFERENCES "play_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playtime_intervals" ADD CONSTRAINT "playtime_intervals_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "play_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playtime_intervals" ADD CONSTRAINT "playtime_intervals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playtime_intervals" ADD CONSTRAINT "playtime_intervals_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playtime_daily" ADD CONSTRAINT "playtime_daily_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playtime_daily" ADD CONSTRAINT "playtime_daily_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "achievement_definitions" ADD CONSTRAINT "achievement_definitions_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_game_id_achievement_id_fkey" FOREIGN KEY ("game_id", "achievement_id") REFERENCES "achievement_definitions"("game_id", "stable_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backups" ADD CONSTRAINT "backups_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backups" ADD CONSTRAINT "backups_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backups" ADD CONSTRAINT "backups_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backups" ADD CONSTRAINT "backups_blob_hash_fkey" FOREIGN KEY ("blob_hash") REFERENCES "blobs"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_operations" ADD CONSTRAINT "backup_operations_backup_id_fkey" FOREIGN KEY ("backup_id") REFERENCES "backups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backup_operations" ADD CONSTRAINT "backup_operations_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
