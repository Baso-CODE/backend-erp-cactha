\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
BEGIN
 IF current_database() <> 'erp_catha' OR current_user <> 'catha_admin' OR session_user <> 'catha_admin' THEN RAISE EXCEPTION 'Wrong production database or administrator'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catha_admin' AND rolsuper AND rolcanlogin) THEN RAISE EXCEPTION 'Administrator not verified'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catha_migration' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Migration owner not verified'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catha_runtime' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls) OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='catha_runtime')) THEN RAISE EXCEPTION 'Runtime role not verified'; END IF;
 IF has_schema_privilege('catha_runtime','public','CREATE') OR has_database_privilege('catha_runtime',current_database(),'CREATE') THEN RAISE EXCEPTION 'Runtime has DDL privileges'; END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('User','Permission','Role','RolePermission','AuditLog') AND c.relkind='r' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname='catha_migration'))<>5 THEN RAISE EXCEPTION 'Base table owners differ'; END IF;
END $$;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('KnowledgeFolder','KnowledgeDocument','KnowledgeDocumentVersion','KnowledgeFolderGrant','KnowledgeAttachment')) OR EXISTS (SELECT 1 FROM public."Permission" WHERE code IN ('knowledge.read','knowledge.write','knowledge.archive')) THEN RAISE EXCEPTION 'DKB objects already exist or partial install; stop and reconcile'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public."Role" WHERE code='OWNER' AND "isActive") THEN RAISE EXCEPTION 'Active OWNER role missing'; END IF;
END $$;
SELECT current_database() AS database, current_user AS administrator, 'PASS clean DKB production preflight' AS result;
COMMIT;
