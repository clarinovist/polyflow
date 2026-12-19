-- Reconcile schema.prisma objects that no earlier migration creates.
-- Production databases already received most of them outside migrations, so
-- every statement is idempotent: it adds only what is missing and never drops
-- or rewrites existing data. Legacy objects not in schema.prisma (for example a
-- lowercase "tenant" table or "Tenant"."slug") are intentionally left alone.

-- Enum values used by the app (sales/PO unit picker, delivery schedule weeks).
ALTER TYPE "Unit" ADD VALUE IF NOT EXISTS 'KARTON';
ALTER TYPE "ScheduleStatus" ADD VALUE IF NOT EXISTS 'ACTIVE';
ALTER TYPE "ScheduleStatus" ADD VALUE IF NOT EXISTS 'CLOSED';

-- Nullable columns: adding them never touches existing rows.
ALTER TABLE "ProductionExecution" ADD COLUMN IF NOT EXISTS "photoUrl" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "discountAmount" DECIMAL(15,2);
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "shippingCost" DECIMAL(15,2);
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "taxAmount" DECIMAL(15,2);
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "taxAmount" DECIMAL(15,2);
ALTER TABLE "PurchaseOrderItem" ADD COLUMN IF NOT EXISTS "taxPercent" DECIMAL(5,2);
ALTER TABLE "SalesOrder" ADD COLUMN IF NOT EXISTS "shippingCost" DECIMAL(15,2);

-- Machine operator assignment (same DDL as the production databases).
CREATE TABLE IF NOT EXISTS "MachineOperator" (
    "id" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    CONSTRAINT "MachineOperator_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "MachineOperator_employeeId_idx" ON "MachineOperator"("employeeId");
CREATE INDEX IF NOT EXISTS "MachineOperator_machineId_idx" ON "MachineOperator"("machineId");
CREATE UNIQUE INDEX IF NOT EXISTS "MachineOperator_machineId_employeeId_key" ON "MachineOperator"("machineId", "employeeId");
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MachineOperator_employeeId_fkey') THEN
        ALTER TABLE "MachineOperator" ADD CONSTRAINT "MachineOperator_employeeId_fkey"
            FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MachineOperator_machineId_fkey') THEN
        ALTER TABLE "MachineOperator" ADD CONSTRAINT "MachineOperator_machineId_fkey"
            FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Tenant knowledge: schema.prisma declares enums, 20260726_add_tenant_knowledge
-- created TEXT columns. Convert only while a column is still TEXT; the cast
-- fails loudly (rolling back this migration) if a row holds an unknown value.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TenantKnowledgeStatus') THEN
        CREATE TYPE "TenantKnowledgeStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TenantKnowledgeSensitivity') THEN
        CREATE TYPE "TenantKnowledgeSensitivity" AS ENUM ('INTERNAL', 'RESTRICTED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'TenantKnowledgeSource') THEN
        CREATE TYPE "TenantKnowledgeSource" AS ENUM ('HUMAN', 'IMPORTED', 'AUTO_DRAFT');
    END IF;
END $$;

DO $$
DECLARE
    spec RECORD;
BEGIN
    FOR spec IN
        SELECT * FROM (VALUES
            ('status', 'TenantKnowledgeStatus', 'DRAFT'),
            ('sensitivity', 'TenantKnowledgeSensitivity', 'INTERNAL'),
            ('source', 'TenantKnowledgeSource', 'HUMAN')
        ) AS t(col, enum_type, default_value)
    LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = 'TenantKnowledgeArticle'
              AND column_name = spec.col
              AND data_type = 'text'
        ) THEN
            EXECUTE format('ALTER TABLE "TenantKnowledgeArticle" ALTER COLUMN %I DROP DEFAULT', spec.col);
            EXECUTE format('ALTER TABLE "TenantKnowledgeArticle" ALTER COLUMN %I TYPE %I USING %I::%I',
                spec.col, spec.enum_type, spec.col, spec.enum_type);
            EXECUTE format('ALTER TABLE "TenantKnowledgeArticle" ALTER COLUMN %I SET DEFAULT %L::%I',
                spec.col, spec.default_value, spec.enum_type);
        END IF;
    END LOOP;
END $$;
