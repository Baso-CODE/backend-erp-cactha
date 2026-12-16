\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $$
BEGIN
 IF current_database() <> 'erp_catha' OR current_user <> 'catha_admin' OR session_user <> 'catha_admin' THEN RAISE EXCEPTION 'Wrong production database or administrator'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catha_admin' AND rolsuper AND rolcanlogin) THEN RAISE EXCEPTION 'Administrator not verified'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catha_migration' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Migration owner not verified'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='catha_runtime' AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls) OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='catha_runtime')) THEN RAISE EXCEPTION 'Runtime role not verified'; END IF;
 IF has_schema_privilege('catha_runtime','public','CREATE') OR has_database_privilege('catha_runtime',current_database(),'CREATE') THEN RAISE EXCEPTION 'Runtime has DDL privileges'; END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('User','Permission','Role','RolePermission','AuditLog') AND c.relkind='r' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname='catha_migration'))<>5 THEN RAISE EXCEPTION 'Base table owners differ'; END IF;
END $$;
DO $$
DECLARE t text; p text; expected boolean; actual boolean;
BEGIN
 IF current_database()<>'erp_catha' OR session_user<>'catha_admin' THEN RAISE EXCEPTION 'Wrong database or session'; END IF;
 FOREACH t IN ARRAY ARRAY['KnowledgeFolder','KnowledgeDocument','KnowledgeDocumentVersion','KnowledgeFolderGrant','KnowledgeAttachment'] LOOP
   IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=t AND c.relkind='r' AND c.relowner=(SELECT oid FROM pg_roles WHERE rolname='catha_migration')) THEN RAISE EXCEPTION 'Missing table or invalid owner: %',t; END IF;
   FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
     expected := p IN ('SELECT','INSERT') OR (p='UPDATE' AND t IN ('KnowledgeFolder','KnowledgeDocument','KnowledgeAttachment')) OR (p='DELETE' AND t='KnowledgeFolderGrant');
     actual := has_table_privilege('catha_runtime',format('public.%I',t),p);
     IF actual IS DISTINCT FROM expected OR has_table_privilege('catha_runtime',format('public.%I',t),p||' WITH GRANT OPTION') THEN RAISE EXCEPTION 'Unexpected runtime grant: % %',t,p; END IF;
   END LOOP;
 END LOOP;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (c.relname,obj_description(c.oid,'pg_class')) IN (('KnowledgeFolder','CATHA_KNOWLEDGE_DKB2'),('KnowledgeDocument','CATHA_KNOWLEDGE_DKB2'),('KnowledgeDocumentVersion','CATHA_KNOWLEDGE_DKB4'),('KnowledgeAttachment','CATHA_KNOWLEDGE_DKB5'),('KnowledgeFolderGrant','CATHA_KNOWLEDGE_DKB6')))<>5 THEN RAISE EXCEPTION 'Knowledge markers missing'; END IF;
 IF (SELECT count(*) FROM pg_attribute WHERE attrelid IN ('public."KnowledgeDocument"'::regclass,'public."KnowledgeDocumentVersion"'::regclass) AND attname='publishedAt' AND NOT attisdropped AND col_description(attrelid,attnum)='CATHA_KNOWLEDGE_DKB7')<>2 THEN RAISE EXCEPTION 'Publication columns missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public."KnowledgeDocument_publication_idx"') AND indisvalid AND indisready) THEN RAISE EXCEPTION 'Publication index missing'; END IF;
 IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid IN ('public."KnowledgeFolder"'::regclass,'public."KnowledgeDocument"'::regclass,'public."KnowledgeDocumentVersion"'::regclass,'public."KnowledgeFolderGrant"'::regclass,'public."KnowledgeAttachment"'::regclass) AND NOT convalidated) THEN RAISE EXCEPTION 'Unvalidated knowledge constraints'; END IF;
 IF EXISTS (SELECT 1 FROM public."KnowledgeDocument" d LEFT JOIN public."KnowledgeDocumentVersion" v ON v."documentId"=d.id AND v.revision=d.revision WHERE v."documentId" IS NULL OR (v.title,v.content,v."richContent",v."folderId",v."archivedAt",v."actorId",v."publishedAt") IS DISTINCT FROM (d.title,d.content,d."richContent",d."folderId",d."archivedAt",d."updatedById",d."publishedAt")) THEN RAISE EXCEPTION 'Current snapshot mismatch'; END IF;
 IF EXISTS (SELECT 1 FROM public."KnowledgeFolderGrant" g JOIN public."KnowledgeFolder" f ON f.id=g."folderId" WHERE NOT f.restricted) THEN RAISE EXCEPTION 'Invalid folder grants'; END IF;
 IF (SELECT count(*) FROM public."RolePermission" rp JOIN public."Role" r ON r.id=rp."roleId" JOIN public."Permission" p ON p.id=rp."permissionId" WHERE r.code='OWNER' AND r."isActive" AND rp.scope='ALL' AND p.code IN ('knowledge.read','knowledge.write','knowledge.archive'))<>3 THEN RAISE EXCEPTION 'Owner permission bootstrap missing'; END IF;
 IF (SELECT coalesce(sum("fileSize"),0) FROM public."KnowledgeAttachment")>262144000 THEN RAISE EXCEPTION 'Attachment quota exceeded'; END IF;
 IF EXISTS (SELECT 1 FROM public."KnowledgeAttachment" GROUP BY "documentId" HAVING count(*)>10) OR EXISTS (SELECT 1 FROM public."KnowledgeFolderGrant" GROUP BY "folderId" HAVING count(*)>100) THEN RAISE EXCEPTION 'Module quotas exceeded'; END IF;
END $$;
SELECT current_database() AS database, session_user AS administrator;
SELECT c.relname AS table_name, pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('KnowledgeFolder','KnowledgeDocument','KnowledgeDocumentVersion','KnowledgeFolderGrant','KnowledgeAttachment') ORDER BY c.relname;
SELECT 'PASS DKB production ownership, runtime grants, publication and snapshot checks' AS result;
COMMIT;
