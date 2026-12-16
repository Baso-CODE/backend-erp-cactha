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
