CREATE TABLE "system_metadata" (
  "key" VARCHAR(100) NOT NULL,
  "value" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "system_metadata_pkey" PRIMARY KEY ("key")
);
