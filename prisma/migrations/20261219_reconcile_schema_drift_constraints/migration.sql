-- Second half of the schema.prisma <-> migration reconciliation. Only objects
-- schema.prisma intends and the databases lack are changed here; where
-- production already behaves deliberately (RESTRICT delivery FKs, finance FKs
-- without ON UPDATE CASCADE, timestamptz columns, column defaults) schema.prisma
-- was aligned to the database instead. Every statement is idempotent.

-- ppnMode: 20261018_ppn_mode_history used ADD COLUMN IF NOT EXISTS, so databases
-- that already had a nullable column kept it nullable.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "SalesOrderItem" WHERE "ppnMode" IS NULL)
        OR EXISTS (SELECT 1 FROM "PurchaseOrderItem" WHERE "ppnMode" IS NULL) THEN
        RAISE EXCEPTION 'ppnMode has NULL rows; backfill them before this migration';
    END IF;
END $$;
ALTER TABLE "SalesOrderItem" ALTER COLUMN "ppnMode" SET DEFAULT 'EXCLUDE';
ALTER TABLE "SalesOrderItem" ALTER COLUMN "ppnMode" SET NOT NULL;
ALTER TABLE "PurchaseOrderItem" ALTER COLUMN "ppnMode" SET DEFAULT 'EXCLUDE';
ALTER TABLE "PurchaseOrderItem" ALTER COLUMN "ppnMode" SET NOT NULL;

-- Indexes declared in schema.prisma but missing in some databases.
CREATE INDEX IF NOT EXISTS "FixedAsset_productVariantId_idx" ON "FixedAsset"("productVariantId");
CREATE INDEX IF NOT EXISTS "FixedAsset_purchaseOrderId_idx" ON "FixedAsset"("purchaseOrderId");
CREATE INDEX IF NOT EXISTS "FixedAsset_goodsReceiptId_idx" ON "FixedAsset"("goodsReceiptId");
CREATE INDEX IF NOT EXISTS "MaterialOrder_createdById_idx" ON "MaterialOrder"("createdById");

-- idempotencyKey: a partial unique index (WHERE NOT NULL) is equivalent to a
-- plain one in PostgreSQL (NULLs are distinct); use the form Prisma declares.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['SalesOrder', 'PurchaseOrder'] LOOP
        IF EXISTS (
            SELECT 1 FROM pg_indexes
            WHERE schemaname = current_schema() AND indexname = t || '_idempotencyKey_key'
              AND indexdef LIKE '% WHERE %'
        ) THEN
            EXECUTE format('DROP INDEX %I', t || '_idempotencyKey_key');
        END IF;
        EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I ("idempotencyKey")', t || '_idempotencyKey_key', t);
    END LOOP;
END $$;

-- Names Prisma derives (63-character truncation, renamed relation field).
ALTER INDEX IF EXISTS "AssistantDurableBinding_tenantId_userId_channel_accessScopeHash" RENAME TO "AssistantDurableBinding_tenantId_userId_channel_accessScope_key";
ALTER INDEX IF EXISTS "AssistantDurableSubmission_tenantId_userId_channel_requestId_ke" RENAME TO "AssistantDurableSubmission_tenantId_userId_channel_requestI_key";
ALTER INDEX IF EXISTS "EmployeeShiftAssignment_employeeId_effectiveFrom_effectiveTo_id" RENAME TO "EmployeeShiftAssignment_employeeId_effectiveFrom_effectiveT_idx";
ALTER INDEX IF EXISTS "HelpConversation_tenantId_userId_channel_accessScopeHash_workCo" RENAME TO "HelpConversation_tenantId_userId_channel_accessScopeHash_wo_idx";
ALTER INDEX IF EXISTS "MaintenanceSparePartNeed_requestId_idx" RENAME TO "MaintenanceSparePartNeed_maintenanceRequestId_idx";
ALTER INDEX IF EXISTS "TenantModule_tenantId_moduleKey_idx" RENAME TO "TenantModule_tenantId_moduleKey_key";
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenanceSparePartNeed_requestId_fkey') THEN
        ALTER TABLE "MaintenanceSparePartNeed"
            RENAME CONSTRAINT "MaintenanceSparePartNeed_requestId_fkey" TO "MaintenanceSparePartNeed_maintenanceRequestId_fkey";
    END IF;
END $$;

-- Maintenance FK actions as schema.prisma declares them (tables are new).
ALTER TABLE "MaintenanceRequest" DROP CONSTRAINT IF EXISTS "MaintenanceRequest_machineId_fkey";
ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_machineId_fkey"
    FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MaintenanceSparePartNeed" DROP CONSTRAINT IF EXISTS "MaintenanceSparePartNeed_productVariantId_fkey";
ALTER TABLE "MaintenanceSparePartNeed" ADD CONSTRAINT "MaintenanceSparePartNeed_productVariantId_fkey"
    FOREIGN KEY ("productVariantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Foreign keys schema.prisma declares that no migration created.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaterialOrder_createdById_fkey') THEN
        ALTER TABLE "MaterialOrder" ADD CONSTRAINT "MaterialOrder_createdById_fkey"
            FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaterialOrder_approvedById_fkey') THEN
        ALTER TABLE "MaterialOrder" ADD CONSTRAINT "MaterialOrder_approvedById_fkey"
            FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenanceRequest_createdById_fkey') THEN
        ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_createdById_fkey"
            FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MaintenanceRequest_approvedById_fkey') THEN
        ALTER TABLE "MaintenanceRequest" ADD CONSTRAINT "MaintenanceRequest_approvedById_fkey"
            FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    -- Some databases hold assistant messages whose conversation is gone. NOT VALID
    -- enforces the FK (and the cascade) for new rows without deleting old ones.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'HelpMessage_conversationId_fkey') THEN
        ALTER TABLE "HelpMessage" ADD CONSTRAINT "HelpMessage_conversationId_fkey"
            FOREIGN KEY ("conversationId") REFERENCES "HelpConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'HelpToolExecution_conversationId_fkey') THEN
        ALTER TABLE "HelpToolExecution" ADD CONSTRAINT "HelpToolExecution_conversationId_fkey"
            FOREIGN KEY ("conversationId") REFERENCES "HelpConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
    END IF;
END $$;
