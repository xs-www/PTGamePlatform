-- @static-doc
-- 作用：M5 增量迁移：为游戏增加维护期字段并创建 deployments 表、索引与单游戏活跃部署唯一约束。
--
-- ## 契约与约束
-- - 只新增列/表/约束，不改 M1–M4 旧数据；维护期字段对旧发行默认 false。
-- - deployments 每个 release 至多一条，且同一 game 最多一条 status=active 的部署。
-- @end-static-doc

-- AlterTable
ALTER TABLE "games"
ADD COLUMN "maintenance" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "maintenance_reason" TEXT;

-- CreateTable
CREATE TABLE "deployments" (
    "id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "release_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'building',
    "image_tag" TEXT,
    "image_digest" TEXT,
    "container_name" TEXT,
    "container_id" TEXT,
    "upstream_host" TEXT,
    "upstream_port" INTEGER,
    "protocol_version" TEXT,
    "health_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "activated_at" TIMESTAMPTZ(3),
    "stopped_at" TIMESTAMPTZ(3),

    CONSTRAINT "deployments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "deployments_release_id_key" ON "deployments"("release_id");

-- CreateIndex
CREATE INDEX "deployments_game_id_status_idx" ON "deployments"("game_id", "status");

-- CreateIndex (Prisma schema cannot express a partial unique index)
CREATE UNIQUE INDEX "deployments_one_active_per_game" ON "deployments"("game_id") WHERE "status" = 'active';

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
