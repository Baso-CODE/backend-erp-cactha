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
