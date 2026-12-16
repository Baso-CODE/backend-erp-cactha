-- First run production-preflight.sql. Confirm backup and backend maintenance before pasting this entire file in psql.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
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
SET LOCAL ROLE catha_migration;
-- Apply only to an existing Catha development database. Transaction supplied by installer.
CREATE TABLE public."KnowledgeFolder" (
 "id" TEXT NOT NULL, "name" TEXT NOT NULL, "createdById" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "KnowledgeFolder_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "KnowledgeFolder_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 100),
 CONSTRAINT "KnowledgeFolder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "KnowledgeFolder_name_key" ON public."KnowledgeFolder"("name");
CREATE INDEX "KnowledgeFolder_createdById_idx" ON public."KnowledgeFolder"("createdById");
CREATE TABLE public."KnowledgeDocument" (
 "id" TEXT NOT NULL, "title" TEXT NOT NULL, "content" TEXT NOT NULL, "folderId" TEXT,
 "createdById" TEXT NOT NULL, "updatedById" TEXT NOT NULL, "revision" INTEGER NOT NULL DEFAULT 1,
 "archivedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "KnowledgeDocument_title_check" CHECK (char_length(btrim("title")) BETWEEN 1 AND 200),
 CONSTRAINT "KnowledgeDocument_content_check" CHECK (char_length("content") <= 50000),
 CONSTRAINT "KnowledgeDocument_revision_check" CHECK ("revision" >= 1),
 CONSTRAINT "KnowledgeDocument_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES public."KnowledgeFolder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeDocument_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "KnowledgeDocument_archivedAt_updatedAt_id_idx" ON public."KnowledgeDocument"("archivedAt","updatedAt","id");
CREATE INDEX "KnowledgeDocument_folderId_idx" ON public."KnowledgeDocument"("folderId");
CREATE INDEX "KnowledgeDocument_createdById_idx" ON public."KnowledgeDocument"("createdById");
CREATE INDEX "KnowledgeDocument_updatedById_idx" ON public."KnowledgeDocument"("updatedById");
COMMENT ON TABLE public."KnowledgeFolder" IS 'CATHA_KNOWLEDGE_DKB2';
COMMENT ON TABLE public."KnowledgeDocument" IS 'CATHA_KNOWLEDGE_DKB2';
-- Bootstrap only these new permissions. Other role grants are unchanged.
INSERT INTO public."Permission" ("id","code","module","action","description","updatedAt") VALUES
(gen_random_uuid()::text,'knowledge.read','knowledge','read','Melihat knowledge base internal',CURRENT_TIMESTAMP),
(gen_random_uuid()::text,'knowledge.write','knowledge','write','Membuat dan mengubah dokumen dan folder internal',CURRENT_TIMESTAMP),
(gen_random_uuid()::text,'knowledge.archive','knowledge','archive','Mengarsipkan dan memulihkan dokumen internal',CURRENT_TIMESTAMP);
INSERT INTO public."RolePermission" ("roleId","permissionId","scope")
SELECT r.id,p.id,'ALL'::public."AccessScope" FROM public."Role" r CROSS JOIN public."Permission" p
WHERE r.code='OWNER' AND r."isActive" AND p.code IN ('knowledge.read','knowledge.write','knowledge.archive');

-- Additive; local runner supplies transaction and timeout. Stop old backend first.
LOCK TABLE public."KnowledgeDocument" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public."KnowledgeDocument" ADD COLUMN "richContent" JSONB;
ALTER TABLE public."KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_richContent_check" CHECK ("richContent" IS NULL OR (jsonb_typeof("richContent")='object' AND char_length("richContent"::text)<=400000));
CREATE TABLE public."KnowledgeDocumentVersion" (
 "documentId" TEXT NOT NULL, "revision" INTEGER NOT NULL, "title" TEXT NOT NULL,
 "content" TEXT NOT NULL, "richContent" JSONB, "folderId" TEXT, "archivedAt" TIMESTAMP(3),
 "actorId" TEXT NOT NULL, "action" TEXT NOT NULL, "sourceRevision" INTEGER,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "KnowledgeDocumentVersion_pkey" PRIMARY KEY ("documentId","revision"),
 CONSTRAINT "KnowledgeDocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES public."KnowledgeDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeDocumentVersion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeDocumentVersion_revision_check" CHECK ("revision" >= 1),
 CONSTRAINT "KnowledgeDocumentVersion_title_check" CHECK (char_length(btrim("title")) BETWEEN 1 AND 200),
 CONSTRAINT "KnowledgeDocumentVersion_content_check" CHECK (char_length("content") <= 50000),
 CONSTRAINT "KnowledgeDocumentVersion_richContent_check" CHECK ("richContent" IS NULL OR (jsonb_typeof("richContent")='object' AND char_length("richContent"::text)<=400000)),
 CONSTRAINT "KnowledgeDocumentVersion_action_check" CHECK ("action" IN ('BASELINE','CREATE','UPDATE','ARCHIVE','UNARCHIVE','RESTORE_VERSION')),
 CONSTRAINT "KnowledgeDocumentVersion_sourceRevision_check" CHECK (("action"='RESTORE_VERSION' AND "sourceRevision" IS NOT NULL AND "sourceRevision">=1 AND "sourceRevision"<"revision") OR ("action"<>'RESTORE_VERSION' AND "sourceRevision" IS NULL))
);
CREATE INDEX "KnowledgeDocumentVersion_actorId_idx" ON public."KnowledgeDocumentVersion"("actorId");
INSERT INTO public."KnowledgeDocumentVersion" ("documentId","revision","title","content","richContent","folderId","archivedAt","actorId","action","createdAt")
SELECT "id","revision","title","content","richContent","folderId","archivedAt","updatedById",'BASELINE',"updatedAt" FROM public."KnowledgeDocument";
COMMENT ON TABLE public."KnowledgeDocumentVersion" IS 'CATHA_KNOWLEDGE_DKB4';
COMMENT ON COLUMN public."KnowledgeDocument"."richContent" IS 'CATHA_KNOWLEDGE_DKB4';

-- Additive only. Stop old backend before applying. Existing folders stay open to internal readers.
LOCK TABLE public."KnowledgeFolder", public."KnowledgeDocument" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public."KnowledgeFolder" ADD COLUMN "restricted" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public."KnowledgeFolder" ADD CONSTRAINT "KnowledgeFolder_revision_check" CHECK (revision>=1);
CREATE TABLE public."KnowledgeFolderGrant" (
 "folderId" TEXT NOT NULL, "userId" TEXT NOT NULL, "canWrite" BOOLEAN NOT NULL DEFAULT false,
 CONSTRAINT "KnowledgeFolderGrant_pkey" PRIMARY KEY ("folderId","userId"),
 CONSTRAINT "KnowledgeFolderGrant_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES public."KnowledgeFolder"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeFolderGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "KnowledgeFolderGrant_userId_idx" ON public."KnowledgeFolderGrant"("userId");
CREATE TABLE public."KnowledgeAttachment" (
 id TEXT NOT NULL, "documentId" TEXT NOT NULL, "fileName" TEXT NOT NULL, "mimeType" TEXT NOT NULL, "fileSize" INTEGER NOT NULL, bytes BYTEA NOT NULL, "uploadedById" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "archivedAt" TIMESTAMP(3), revision INTEGER NOT NULL DEFAULT 1,
 CONSTRAINT "KnowledgeAttachment_pkey" PRIMARY KEY (id),
 CONSTRAINT "KnowledgeAttachment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES public."KnowledgeDocument"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeAttachment_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES public."User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "KnowledgeAttachment_fileSize_check" CHECK ("fileSize" BETWEEN 1 AND 5242880 AND "fileSize"=octet_length(bytes)),
 CONSTRAINT "KnowledgeAttachment_fileName_check" CHECK (char_length(btrim("fileName")) BETWEEN 1 AND 180),
 CONSTRAINT "KnowledgeAttachment_mimeType_check" CHECK ("mimeType" IN ('application/pdf','image/png','image/jpeg','image/webp','text/plain')),
 CONSTRAINT "KnowledgeAttachment_revision_check" CHECK (revision>=1)
);
CREATE INDEX "KnowledgeAttachment_documentId_createdAt_idx" ON public."KnowledgeAttachment"("documentId","createdAt");
CREATE INDEX "KnowledgeAttachment_uploadedById_idx" ON public."KnowledgeAttachment"("uploadedById");
COMMENT ON TABLE public."KnowledgeFolderGrant" IS 'CATHA_KNOWLEDGE_DKB6';
COMMENT ON TABLE public."KnowledgeAttachment" IS 'CATHA_KNOWLEDGE_DKB5';
COMMENT ON COLUMN public."KnowledgeFolder"."restricted" IS 'CATHA_KNOWLEDGE_DKB6';
COMMENT ON COLUMN public."KnowledgeFolder"."revision" IS 'CATHA_KNOWLEDGE_DKB6';

-- Additive publication state; previous versions remain Draft.
LOCK TABLE public."KnowledgeDocument", public."KnowledgeDocumentVersion" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public."KnowledgeDocument" ADD COLUMN "publishedAt" TIMESTAMP(3);
ALTER TABLE public."KnowledgeDocumentVersion" ADD COLUMN "publishedAt" TIMESTAMP(3);
ALTER TABLE public."KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_publication_check" CHECK ("publishedAt" IS NULL OR "archivedAt" IS NULL);
ALTER TABLE public."KnowledgeDocumentVersion" ADD CONSTRAINT "KnowledgeDocumentVersion_publication_check" CHECK ("publishedAt" IS NULL OR "archivedAt" IS NULL);
ALTER TABLE public."KnowledgeDocumentVersion" DROP CONSTRAINT "KnowledgeDocumentVersion_action_check";
ALTER TABLE public."KnowledgeDocumentVersion" ADD CONSTRAINT "KnowledgeDocumentVersion_action_check" CHECK ("action" IN ('BASELINE','CREATE','UPDATE','ARCHIVE','UNARCHIVE','RESTORE_VERSION','PUBLISH','UNPUBLISH'));
CREATE INDEX "KnowledgeDocument_publication_idx" ON public."KnowledgeDocument" ("archivedAt","publishedAt","updatedAt","id");
COMMENT ON COLUMN public."KnowledgeDocument"."publishedAt" IS 'CATHA_KNOWLEDGE_DKB7';
COMMENT ON COLUMN public."KnowledgeDocumentVersion"."publishedAt" IS 'CATHA_KNOWLEDGE_DKB7';

REVOKE ALL PRIVILEGES ON TABLE public."KnowledgeFolder", public."KnowledgeDocument", public."KnowledgeDocumentVersion", public."KnowledgeFolderGrant", public."KnowledgeAttachment" FROM PUBLIC, catha_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public."KnowledgeFolder", public."KnowledgeDocument", public."KnowledgeAttachment" TO catha_runtime;
GRANT SELECT, INSERT ON TABLE public."KnowledgeDocumentVersion" TO catha_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE public."KnowledgeFolderGrant" TO catha_runtime;
RESET ROLE;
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
