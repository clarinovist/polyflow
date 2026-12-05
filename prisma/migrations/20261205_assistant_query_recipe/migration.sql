-- Admin-approved read-only query recipes for the assistant (main DB).
-- New enum + table only; no existing data touched.
CREATE TYPE "AssistantQueryRecipeStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'RETIRED');

CREATE TABLE "AssistantQueryRecipe" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "sqlTemplate" TEXT NOT NULL,
    "paramsSchema" JSONB NOT NULL DEFAULT '[]',
    "requiredResource" TEXT NOT NULL,
    "sensitivity" TEXT NOT NULL DEFAULT 'normal',
    "maxRows" INTEGER NOT NULL DEFAULT 50,
    "status" "AssistantQueryRecipeStatus" NOT NULL DEFAULT 'DRAFT',
    "sqlHash" TEXT,
    "source" TEXT NOT NULL DEFAULT 'ADMIN',
    "sourceQuestion" TEXT,
    "clusterId" TEXT,
    "modelMeta" TEXT,
    "createdBy" TEXT,
    "reviewedBy" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AssistantQueryRecipe_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AssistantQueryRecipe_name_key" ON "AssistantQueryRecipe"("name");
CREATE INDEX "AssistantQueryRecipe_status_updatedAt_idx" ON "AssistantQueryRecipe"("status", "updatedAt");
