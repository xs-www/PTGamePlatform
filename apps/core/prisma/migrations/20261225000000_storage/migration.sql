-- CreateTable
CREATE TABLE "blobs" (
    "hash" VARCHAR(64) NOT NULL,
    "bytes" BIGINT NOT NULL,

    CONSTRAINT "blobs_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "storage_bundles" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "archive_state" TEXT NOT NULL DEFAULT 'queued',
    "restore_pending" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "lease_until" TIMESTAMP(3),

    CONSTRAINT "storage_bundles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_files" (
    "bundle_id" UUID NOT NULL,
    "path" VARCHAR(512) NOT NULL,
    "hash" VARCHAR(64) NOT NULL,

    CONSTRAINT "storage_files_pkey" PRIMARY KEY ("bundle_id","path")
);

-- CreateTable
CREATE TABLE "asset_versions" (
    "id" VARCHAR(48) NOT NULL,
    "version" VARCHAR(128) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "category" VARCHAR(80) NOT NULL,
    "tags" TEXT[],
    "preview" TEXT,
    "bundle_id" UUID NOT NULL,

    CONSTRAINT "asset_versions_pkey" PRIMARY KEY ("id","version")
);

-- CreateTable
CREATE TABLE "asset_dependencies" (
    "release_id" UUID NOT NULL,
    "bundle_id" UUID NOT NULL,

    CONSTRAINT "asset_dependencies_pkey" PRIMARY KEY ("release_id","bundle_id")
);

-- CreateTable
CREATE TABLE "version_pins" (
    "user_id" UUID NOT NULL,
    "game_id" VARCHAR(48) NOT NULL,
    "release_id" UUID NOT NULL,

    CONSTRAINT "version_pins_pkey" PRIMARY KEY ("user_id","game_id")
);

-- CreateIndex
CREATE INDEX "storage_bundles_next_attempt_idx" ON "storage_bundles"("next_attempt");

-- CreateIndex
CREATE INDEX "storage_files_hash_idx" ON "storage_files"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "asset_versions_bundle_id_key" ON "asset_versions"("bundle_id");

-- CreateIndex
CREATE INDEX "version_pins_release_id_idx" ON "version_pins"("release_id");

-- AddForeignKey
ALTER TABLE "storage_files" ADD CONSTRAINT "storage_files_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "storage_bundles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "storage_files" ADD CONSTRAINT "storage_files_hash_fkey" FOREIGN KEY ("hash") REFERENCES "blobs"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_versions" ADD CONSTRAINT "asset_versions_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "storage_bundles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "storage_bundles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "version_pins" ADD CONSTRAINT "version_pins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "version_pins" ADD CONSTRAINT "version_pins_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "releases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

