-- Rows left behind by an assistant control-role privilege check: it created a
-- synthetic HelpConversation ("ctl-*") with one message and one tool execution,
-- then deleted the conversation while the child FKs did not exist yet. The
-- FKs were added later as NOT VALID because of these rows
-- (20261219_reconcile_schema_drift_constraints).
--
-- Only orphans carrying that synthetic signature are deleted. Any other orphan
-- aborts the migration, so real conversation history is never removed here.
-- One DO block keeps the delete and the validation atomic; re-running is a no-op.
DO $$
DECLARE
    unexpected_messages integer;
    unexpected_tools integer;
BEGIN
    SELECT count(*) INTO unexpected_messages
    FROM "HelpMessage" m
    WHERE NOT EXISTS (SELECT 1 FROM "HelpConversation" c WHERE c.id = m."conversationId")
      AND NOT (m."conversationId" LIKE 'ctl-%' AND m.role = 'USER' AND m.content = 'synthetic');

    SELECT count(*) INTO unexpected_tools
    FROM "HelpToolExecution" t
    WHERE NOT EXISTS (SELECT 1 FROM "HelpConversation" c WHERE c.id = t."conversationId")
      AND NOT (t."conversationId" LIKE 'ctl-%' AND t."toolName" = 'synthetic_tool');

    IF unexpected_messages > 0 OR unexpected_tools > 0 THEN
        RAISE EXCEPTION 'Non-synthetic orphan Help rows found (messages=%, tool executions=%); resolve them before this migration',
            unexpected_messages, unexpected_tools;
    END IF;

    DELETE FROM "HelpMessage" m
    WHERE NOT EXISTS (SELECT 1 FROM "HelpConversation" c WHERE c.id = m."conversationId");

    DELETE FROM "HelpToolExecution" t
    WHERE NOT EXISTS (SELECT 1 FROM "HelpConversation" c WHERE c.id = t."conversationId");

    ALTER TABLE "HelpMessage" VALIDATE CONSTRAINT "HelpMessage_conversationId_fkey";
    ALTER TABLE "HelpToolExecution" VALIDATE CONSTRAINT "HelpToolExecution_conversationId_fkey";
END $$;
