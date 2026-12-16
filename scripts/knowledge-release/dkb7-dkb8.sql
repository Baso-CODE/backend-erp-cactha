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
