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
