-- @static-doc
-- 作用：M4 增量迁移：创建房间、邀请码、房间成员与一次性实时连接票据表及索引。
--
-- ## 契约与约束
-- - 只新增表/约束，不修改 M1–M3 已有列或数据。
-- - Room 绑定 game_id/release_id/owner；邀请码与实时票据只保存 SHA-256 摘要。
-- @end-static-doc

-- CreateTable
CREATE TABLE "rooms" (
    "id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "release_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'open',
    "max_players" INTEGER NOT NULL DEFAULT 4,
    "reconnect_seconds" INTEGER NOT NULL DEFAULT 30,
    "max_message_bytes" INTEGER NOT NULL DEFAULT 16384,
    "messages_per_second" INTEGER NOT NULL DEFAULT 20,
    "stage" VARCHAR(120),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "closed_reason" TEXT,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_invites" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "code_hash" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_members" (
    "room_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMPTZ(3),
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reconnect_until" TIMESTAMPTZ(3),

    CONSTRAINT "room_members_pkey" PRIMARY KEY ("room_id","user_id")
);

-- CreateTable
CREATE TABLE "realtime_tickets" (
    "id" UUID NOT NULL,
    "ticket_hash" VARCHAR(64) NOT NULL,
    "room_id" UUID NOT NULL,
    "sdk_session_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "realtime_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rooms_game_id_state_idx" ON "rooms"("game_id", "state");

-- CreateIndex
CREATE INDEX "rooms_release_id_idx" ON "rooms"("release_id");

-- CreateIndex
CREATE UNIQUE INDEX "room_invites_code_hash_key" ON "room_invites"("code_hash");

-- CreateIndex
CREATE INDEX "room_invites_room_id_idx" ON "room_invites"("room_id");

-- CreateIndex
CREATE INDEX "room_members_user_id_left_at_idx" ON "room_members"("user_id", "left_at");

-- CreateIndex
CREATE UNIQUE INDEX "realtime_tickets_ticket_hash_key" ON "realtime_tickets"("ticket_hash");

-- CreateIndex
CREATE INDEX "realtime_tickets_room_id_idx" ON "realtime_tickets"("room_id");

-- CreateIndex
CREATE INDEX "realtime_tickets_sdk_session_id_idx" ON "realtime_tickets"("sdk_session_id");

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_invites" ADD CONSTRAINT "room_invites_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "realtime_tickets" ADD CONSTRAINT "realtime_tickets_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "realtime_tickets" ADD CONSTRAINT "realtime_tickets_sdk_session_id_fkey" FOREIGN KEY ("sdk_session_id") REFERENCES "sdk_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
