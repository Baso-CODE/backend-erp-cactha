import { Prisma } from "@prisma/client";
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { container } from "tsyringe";
import { AccessScopeService } from "../../helpers/access-scope.service";
import { authenticateToken } from "../../middleware/auth.middleware";
import { requirePermissions } from "../../middleware/permission.middleware";
import { ApiError } from "../../utils/api-error";
import { PrismaService } from "../prisma/prisma.service";
import {
  archiveInput,
  canAccessKnowledge,
  canPublishContent,
  docInput,
  folderInput,
  historyQuery,
  historyRevision,
  id,
  listInput,
  literalSearchTerm,
  publicationInput,
  restoreInput,
} from "./knowledge-contract";
import {
  attachmentInput,
  folderAllowed,
  MAX_FILES,
  MAX_LIBRARY_BYTES,
  policyInput,
} from "./knowledge-private-contract";
import { normalizeRich } from "./knowledge-rich-contract";
const richValue = (v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull =>
  v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue);
const versionMeta = {
  revision: true,
  title: true,
  folderId: true,
  archivedAt: true,
  publishedAt: true,
  action: true,
  sourceRevision: true,
  createdAt: true,
  actor: { select: { name: true } },
} as const;
type Snapshot = {
  id: string;
  revision: number;
  title: string;
  content: string;
  richContent: Prisma.JsonValue;
  folderId: string | null;
  archivedAt: Date | null;
  publishedAt: Date | null;
};
async function snapshot(
  tx: Prisma.TransactionClient,
  row: Snapshot,
  actorId: string,
  action: string,
  sourceRevision: number | null = null,
) {
  await tx.knowledgeDocumentVersion.create({
    data: {
      documentId: row.id,
      revision: row.revision,
      title: row.title,
      content: row.content,
      richContent: richValue(row.richContent),
      folderId: row.folderId,
      archivedAt: row.archivedAt,
      publishedAt: row.publishedAt,
      actorId,
      action,
      sourceRevision,
    },
  });
}
const selection = {
  id: true,
  title: true,
  folderId: true,
  revision: true,
  archivedAt: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  folder: { select: { id: true, name: true } },
  updatedBy: { select: { name: true } },
} as const;
function parse<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    throw new ApiError(
      e instanceof Error ? e.message : "Input tidak valid.",
      400,
    );
  }
}
function folderWhere(
  actor: string,
  owner: boolean,
  write = false,
): Prisma.KnowledgeFolderWhereInput {
  return owner
    ? {}
    : {
        OR: [
          { restricted: false },
          {
            grants: {
              some: { userId: actor, ...(write ? { canWrite: true } : {}) },
            },
          },
        ],
      };
}
function docWhere(
  actor: string,
  owner: boolean,
  write = false,
): Prisma.KnowledgeDocumentWhereInput {
  return owner
    ? {}
    : {
        OR: [
          { folderId: null },
          { folder: { is: folderWhere(actor, owner, write) } },
        ],
      };
}
async function checkFolder(
  tx: Prisma.TransactionClient,
  folderId: string | null,
  actor: string,
  owner: boolean,
) {
  if (!folderId) return null;
  const row = await tx.knowledgeFolder.findFirst({
    where: { AND: [{ id: folderId }, folderWhere(actor, owner, true)] },
    select: { id: true, restricted: true },
  });
  if (!row)
    throw new ApiError("Folder tidak ditemukan atau akses edit ditolak.", 404);
  return row;
}
async function checkDoc(
  tx: Prisma.TransactionClient,
  key: string,
  actor: string,
  owner: boolean,
  write = false,
) {
  const row = await tx.knowledgeDocument.findFirst({
    where: { AND: [{ id: key }, docWhere(actor, owner, write)] },
    select: {
      id: true,
      folderId: true,
      archivedAt: true,
      folder: { select: { restricted: true } },
    },
  });
  if (!row)
    throw new ApiError(
      "Dokumen tidak ditemukan atau tidak dapat diakses.",
      404,
    );
  return row;
}
const attachmentMeta = {
  id: true,
  fileName: true,
  mimeType: true,
  fileSize: true,
  createdAt: true,
  archivedAt: true,
  revision: true,
  uploadedBy: { select: { name: true } },
} as const;
async function audit(
  tx: Prisma.TransactionClient,
  actor: string,
  action: string,
  entity: string,
  entityId: string,
  details: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: { userId: actor, action, entity, entityId, details },
  });
}
export function knowledgeRouter() {
  const router = Router();
  router.use(authenticateToken);
  router.use(requirePermissions("knowledge.read"));
  const handler =
    (
      permission: string,
      fn: (
        db: Prisma.TransactionClient,
        actor: string,
        req: Request,
        owner: boolean,
      ) => Promise<unknown>,
    ) =>
    async (req: Request, res: Response, next: NextFunction) => {
      res.set("Cache-Control", "private, no-store");
      try {
        const user = (
          req as Request & {
            user?: { id: string; roles: string[]; permissions: string[] };
          }
        ).user;
        if (!user) throw new ApiError("Autentikasi tidak valid.", 401);
        if (!user.permissions.includes(permission))
          throw new ApiError("Akses ditolak.", 403);
        const db = container.resolve(PrismaService);
        const contact = await db.contactPerson.findUnique({
          where: { userId: user.id },
          select: { id: true },
        });
        const scopes = container.resolve(AccessScopeService);
        const read = await scopes.getPermissionScope(user.id, "knowledge.read");
        const action =
          permission === "knowledge.read"
            ? read
            : await scopes.getPermissionScope(user.id, permission);
        if (
          !canAccessKnowledge(user.roles, !!contact, read) ||
          !canAccessKnowledge(user.roles, !!contact, action)
        )
          throw new ApiError(
            "Knowledge base hanya tersedia untuk akses internal scope ALL.",
            403,
          );
        const owner = user.roles.includes("OWNER");
        const data = await db.$transaction(
          async (tx) => {
            if (req.method === "GET" || req.method === "HEAD") {
              await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock_shared(58473,56)`;
            } else {
              await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(58473,56)`;
            }
            return fn(tx, user.id, req, owner);
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
            timeout: 20000,
            maxWait: 5000,
          },
        );
        res.json({ success: true, data });
      } catch (e) {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === "P2002"
        )
          return next(new ApiError("Nama folder sudah digunakan.", 409));
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === "P2034"
        )
          return next(
            new ApiError("Data berubah. Muat ulang dan coba lagi.", 409),
          );
        next(e);
      }
    };
  router.get(
    "/folders",
    handler("knowledge.read", async (db, actor, _req, owner) => {
      const rows = await db.knowledgeFolder.findMany({
        where: folderWhere(actor, owner),
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 501,
        select: {
          id: true,
          name: true,
          restricted: true,
          revision: true,
          grants: { where: { userId: actor }, select: { canWrite: true } },
        },
      });
      if (rows.length > 500)
        throw new ApiError("Folder melebihi batas 500.", 422);
      return rows.map(({ grants, ...row }) => ({
        ...row,
        canEdit: folderAllowed(
          row.restricted,
          grants[0]?.canWrite,
          owner,
          true,
        ),
      }));
    }),
  );
  router.post(
    "/folders",
    handler("knowledge.write", async (db, actor, req, owner) => {
      const input = parse(() => folderInput(req.body));
      const tx = db;
      {
        if ((await tx.knowledgeFolder.count()) >= 500)
          throw new ApiError("Maksimal 500 folder.", 422);
        const row = await tx.knowledgeFolder.create({
          data: { ...input, createdById: actor },
          select: { id: true, name: true },
        });
        await audit(
          tx,
          actor,
          "KNOWLEDGE_FOLDER_CREATE",
          "KnowledgeFolder",
          row.id,
          {},
        );
        return row;
      }
    }),
  );
  router.get(
    "/documents",
    handler("knowledge.read", async (db, actor, req, owner) => {
      const q = parse(() => listInput(req.query));
      const where: Prisma.KnowledgeDocumentWhereInput = {
        AND: [
          docWhere(actor, owner),
          {
            archivedAt: q.archived ? { not: null } : null,
            ...(q.folderId !== undefined ? { folderId: q.folderId } : {}),
            ...(q.publication === "published"
              ? { publishedAt: { not: null } }
              : q.publication === "draft"
                ? { publishedAt: null }
                : {}),
          },
          ...q.terms.map((term) => ({
            OR: [
              {
                title: {
                  contains: literalSearchTerm(term),
                  mode: "insensitive" as const,
                },
              },
              {
                content: {
                  contains: literalSearchTerm(term),
                  mode: "insensitive" as const,
                },
              },
            ],
          })),
        ],
      };
      const tx = db;
      {
        const total = await tx.knowledgeDocument.count({ where });
        const rows = await tx.knowledgeDocument.findMany({
          where,
          select: selection,
          orderBy:
            q.sort === "title"
              ? [{ title: "asc" }, { id: "asc" }]
              : [{ updatedAt: "desc" }, { id: "desc" }],
          skip: (q.page - 1) * q.limit,
          take: q.limit,
        });
        return { rows, total, page: q.page, limit: q.limit };
      }
    }),
  );
  router.get(
    "/documents/:id",
    handler("knowledge.read", async (db, actor, req, owner) => {
      const row = await db.knowledgeDocument.findFirst({
        where: {
          AND: [{ id: parse(() => id(req.params.id)) }, docWhere(actor, owner)],
        },
        select: { ...selection, content: true, richContent: true },
      });
      if (!row) throw new ApiError("Dokumen tidak ditemukan.", 404);
      return row;
    }),
  );
  router.post(
    "/documents",
    handler("knowledge.write", async (db, actor, req, owner) => {
      const input = parse(() => docInput(req.body));
      const tx = db;
      {
        await checkFolder(tx, input.folderId, actor, owner);
        const row = await tx.knowledgeDocument.create({
          data: {
            title: input.title,
            content: input.content,
            richContent: richValue(input.richContent),
            folderId: input.folderId,
            createdById: actor,
            updatedById: actor,
          },
          select: { ...selection, content: true, richContent: true },
        });
        await snapshot(tx, row, actor, "CREATE");
        await audit(
          tx,
          actor,
          "KNOWLEDGE_DOCUMENT_CREATE",
          "KnowledgeDocument",
          row.id,
          { revision: row.revision },
        );
        return row;
      }
    }),
  );
  router.patch(
    "/documents/:id",
    handler("knowledge.write", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        input = parse(() => docInput(req.body, true));
      const tx = db;
      {
        const current = await checkDoc(tx, key, actor, owner, true);
        const destination = await checkFolder(tx, input.folderId, actor, owner);
        if (
          current.folderId !== input.folderId &&
          (current.folder?.restricted || destination?.restricted) &&
          (!owner || !input.confirmMove)
        )
          throw new ApiError(
            "Perpindahan folder terbatas hanya oleh Owner dengan konfirmasi. Seluruh riwayat dan attachment mengikuti akses folder tujuan.",
            403,
          );
        const changed = await tx.knowledgeDocument.updateMany({
          where: {
            id: key,
            revision: input.expectedRevision,
            archivedAt: null,
            ...(!input.hasRichField
              ? { richContent: { equals: Prisma.DbNull } }
              : {}),
          },
          data: {
            title: input.title,
            content: input.content,
            richContent: richValue(input.richContent),
            folderId: input.folderId,
            publishedAt: null,
            updatedById: actor,
            revision: { increment: 1 },
          },
        });
        if (changed.count !== 1)
          throw new ApiError(
            "Dokumen berubah, diarsipkan, atau tidak ditemukan. Muat ulang.",
            409,
          );
        const row = await tx.knowledgeDocument.findUniqueOrThrow({
          where: { id: key },
          select: { ...selection, content: true, richContent: true },
        });
        await snapshot(tx, row, actor, "UPDATE");
        await audit(
          tx,
          actor,
          "KNOWLEDGE_DOCUMENT_UPDATE",
          "KnowledgeDocument",
          key,
          { revision: row.revision },
        );
        return row;
      }
    }),
  );
  router.patch(
    "/documents/:id/archive",
    handler("knowledge.archive", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        input = parse(() => archiveInput(req.body));
      const tx = db;
      {
        await checkDoc(tx, key, actor, owner, true);
        const changed = await tx.knowledgeDocument.updateMany({
          where: {
            id: key,
            revision: input.expectedRevision,
            archivedAt: input.archived ? null : { not: null },
          },
          data: {
            archivedAt: input.archived ? new Date() : null,
            publishedAt: null,
            updatedById: actor,
            revision: { increment: 1 },
          },
        });
        if (changed.count !== 1)
          throw new ApiError("Status dokumen berubah. Muat ulang.", 409);
        const row = await tx.knowledgeDocument.findUniqueOrThrow({
          where: { id: key },
          select: { ...selection, content: true, richContent: true },
        });
        await snapshot(
          tx,
          row,
          actor,
          input.archived ? "ARCHIVE" : "UNARCHIVE",
        );
        await audit(
          tx,
          actor,
          input.archived
            ? "KNOWLEDGE_DOCUMENT_ARCHIVE"
            : "KNOWLEDGE_DOCUMENT_RESTORE",
          "KnowledgeDocument",
          key,
          { revision: row.revision },
        );
        return row;
      }
    }),
  );
  router.get(
    "/documents/:id/versions",
    handler("knowledge.read", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        q = parse(() => historyQuery(req.query));
      const tx = db;
      {
        await checkDoc(tx, key, actor, owner);
        const doc = await tx.knowledgeDocument.findUnique({
          where: { id: key },
          select: { revision: true },
        });
        if (!doc) throw new ApiError("Dokumen tidak ditemukan.", 404);
        const total = await tx.knowledgeDocumentVersion.count({
          where: { documentId: key },
        });
        const rows = await tx.knowledgeDocumentVersion.findMany({
          where: { documentId: key },
          select: versionMeta,
          orderBy: { revision: "desc" },
          skip: (q.page - 1) * q.limit,
          take: q.limit,
        });
        return {
          rows,
          total,
          page: q.page,
          limit: q.limit,
          currentRevision: doc.revision,
        };
      }
    }),
  );
  router.get(
    "/documents/:id/versions/:revision",
    handler("knowledge.read", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        rev = parse(() => historyRevision(req.params.revision));
      await checkDoc(db, key, actor, owner);
      const row = await db.knowledgeDocumentVersion.findUnique({
        where: { documentId_revision: { documentId: key, revision: rev } },
        select: { ...versionMeta, content: true, richContent: true },
      });
      if (!row) throw new ApiError("Versi tidak ditemukan.", 404);
      return row;
    }),
  );
  router.post(
    "/documents/:id/versions/:revision/restore",
    handler("knowledge.write", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        rev = parse(() => historyRevision(req.params.revision)),
        input = parse(() => restoreInput(req.body));
      const tx = db;
      {
        await checkDoc(tx, key, actor, owner, true);
        const old = await tx.knowledgeDocumentVersion.findUnique({
          where: { documentId_revision: { documentId: key, revision: rev } },
        });
        if (!old) throw new ApiError("Versi tidak ditemukan.", 404);
        if (rev >= input.expectedRevision)
          throw new ApiError("Pilih versi sebelum versi aktif.", 409);
        const rich =
          old.richContent === null ? null : normalizeRich(old.richContent);
        const changed = await tx.knowledgeDocument.updateMany({
          where: {
            id: key,
            revision: input.expectedRevision,
            archivedAt: null,
          },
          data: {
            title: old.title,
            content: rich ? rich.plain : old.content,
            richContent: richValue(rich?.document ?? null),
            publishedAt: null,
            updatedById: actor,
            revision: { increment: 1 },
          },
        });
        if (changed.count !== 1)
          throw new ApiError(
            "Dokumen berubah, diarsipkan, atau tidak ditemukan. Muat ulang.",
            409,
          );
        const row = await tx.knowledgeDocument.findUniqueOrThrow({
          where: { id: key },
          select: { ...selection, content: true, richContent: true },
        });
        await snapshot(tx, row, actor, "RESTORE_VERSION", rev);
        await audit(
          tx,
          actor,
          "KNOWLEDGE_VERSION_RESTORE",
          "KnowledgeDocument",
          key,
          { revision: row.revision, sourceRevision: rev },
        );
        return row;
      }
    }),
  );

  router.patch(
    "/documents/:id/publication",
    handler("knowledge.write", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        input = parse(() => publicationInput(req.body));
      await checkDoc(db, key, actor, owner, true);
      const current = await db.knowledgeDocument.findUniqueOrThrow({
        where: { id: key },
        select: {
          content: true,
          revision: true,
          archivedAt: true,
          publishedAt: true,
        },
      });
      if (
        current.archivedAt ||
        current.revision !== input.expectedRevision ||
        Boolean(current.publishedAt) === input.published
      )
        throw new ApiError(
          "Status atau revisi dokumen berubah. Muat ulang.",
          409,
        );
      if (input.published && !canPublishContent(current.content))
        throw new ApiError(
          "Isi dokumen wajib tersedia sebelum publikasi.",
          400,
        );
      const changed = await db.knowledgeDocument.updateMany({
        where: { id: key, revision: input.expectedRevision, archivedAt: null },
        data: {
          publishedAt: input.published ? new Date() : null,
          updatedById: actor,
          revision: { increment: 1 },
        },
      });
      if (changed.count !== 1)
        throw new ApiError("Revisi dokumen berubah.", 409);
      const row = await db.knowledgeDocument.findUniqueOrThrow({
        where: { id: key },
        select: { ...selection, content: true, richContent: true },
      });
      const action = input.published ? "PUBLISH" : "UNPUBLISH";
      await snapshot(db, row, actor, action);
      await audit(
        db,
        actor,
        "KNOWLEDGE_DOCUMENT_" + action,
        "KnowledgeDocument",
        key,
        { revision: row.revision },
      );
      return row;
    }),
  );
  router.get(
    "/access-users",
    handler("knowledge.write", async (db, _actor, req, owner) => {
      if (!owner)
        throw new ApiError("Hanya Owner dapat mengatur akses folder.", 403);
      const search = req.query.search ?? "";
      if (
        typeof search !== "string" ||
        search.length > 100 ||
        search.includes("\u0000")
      )
        throw new ApiError("Pencarian tidak valid.", 400);
      return db.user.findMany({
        where: {
          isActive: true,
          clientContact: { is: null },
          roles: { none: { role: { code: "CLIENT", isActive: true } } },
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
          ],
        },
        select: { id: true, name: true, email: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 30,
      });
    }),
  );
  router.get(
    "/folders/:id/access",
    handler("knowledge.write", async (db, _actor, req, owner) => {
      if (!owner)
        throw new ApiError("Hanya Owner dapat mengatur akses folder.", 403);
      const row = await db.knowledgeFolder.findUnique({
        where: { id: parse(() => id(req.params.id)) },
        select: {
          id: true,
          name: true,
          restricted: true,
          revision: true,
          grants: {
            select: {
              userId: true,
              canWrite: true,
              user: { select: { name: true, email: true, isActive: true } },
            },
            orderBy: { userId: "asc" },
          },
        },
      });
      if (!row) throw new ApiError("Folder tidak ditemukan.", 404);
      return row;
    }),
  );
  router.patch(
    "/folders/:id/access",
    handler("knowledge.write", async (db, actor, req, owner) => {
      if (!owner)
        throw new ApiError("Hanya Owner dapat mengatur akses folder.", 403);
      const key = parse(() => id(req.params.id)),
        input = parse(() => policyInput(req.body));
      const old = await db.knowledgeFolder.findUnique({
        where: { id: key },
        select: { restricted: true, revision: true },
      });
      if (!old) throw new ApiError("Folder tidak ditemukan.", 404);
      if (old.revision !== input.expectedRevision)
        throw new ApiError("Kebijakan folder berubah. Muat ulang.", 409);
      if (old.restricted && !input.restricted && !input.confirmExposure)
        throw new ApiError(
          "Konfirmasi diperlukan: seluruh dokumen, riwayat dan attachment akan tersedia untuk pembaca internal.",
          409,
        );
      if (input.grants.length) {
        const count = await db.user.count({
          where: {
            id: { in: input.grants.map((g) => g.userId) },
            isActive: true,
            clientContact: { is: null },
            roles: { none: { role: { code: "CLIENT", isActive: true } } },
          },
        });
        if (count !== input.grants.length)
          throw new ApiError("Pilih hanya akun internal aktif.", 400);
      }
      const changed = await db.knowledgeFolder.updateMany({
        where: { id: key, revision: input.expectedRevision },
        data: {
          name: input.name,
          restricted: input.restricted,
          revision: { increment: 1 },
        },
      });
      if (changed.count !== 1)
        throw new ApiError("Kebijakan folder berubah.", 409);
      await db.knowledgeFolderGrant.deleteMany({ where: { folderId: key } });
      if (input.grants.length)
        await db.knowledgeFolderGrant.createMany({
          data: input.grants.map((g) => ({ folderId: key, ...g })),
        });
      await audit(
        db,
        actor,
        "KNOWLEDGE_FOLDER_POLICY",
        "KnowledgeFolder",
        key,
        {
          restricted: input.restricted,
          revision: input.expectedRevision + 1,
          grantCount: input.grants.length,
        },
      );
      return { id: key, revision: input.expectedRevision + 1 };
    }),
  );
  router.get(
    "/documents/:id/attachments",
    handler("knowledge.read", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id));
      await checkDoc(db, key, actor, owner);
      return db.knowledgeAttachment.findMany({
        where: { documentId: key },
        select: attachmentMeta,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MAX_FILES,
      });
    }),
  );
  router.post(
    "/documents/:id/attachments",
    handler("knowledge.write", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        doc = await checkDoc(db, key, actor, owner, true);
      if (doc.archivedAt) throw new ApiError("Dokumen diarsipkan.", 409);
      const input = parse(() => attachmentInput(req.body));
      if (
        (await db.knowledgeAttachment.count({ where: { documentId: key } })) >=
        MAX_FILES
      )
        throw new ApiError(
          "Maksimal 10 attachment per dokumen, termasuk arsip.",
          422,
        );
      const sum = await db.knowledgeAttachment.aggregate({
        _sum: { fileSize: true },
      });
      if ((sum._sum.fileSize ?? 0) + input.fileSize > MAX_LIBRARY_BYTES)
        throw new ApiError(
          "Kapasitas attachment knowledge base penuh (250 MiB).",
          422,
        );
      const row = await db.knowledgeAttachment.create({
        data: { documentId: key, uploadedById: actor, ...input },
        select: attachmentMeta,
      });
      await audit(
        db,
        actor,
        "KNOWLEDGE_ATTACHMENT_UPLOAD",
        "KnowledgeDocument",
        key,
        { attachmentId: row.id, fileSize: row.fileSize },
      );
      return row;
    }),
  );
  router.get(
    "/documents/:id/attachments/:attachmentId/download",
    handler("knowledge.read", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        attachmentId = parse(() => id(req.params.attachmentId));
      await checkDoc(db, key, actor, owner);
      const row = await db.knowledgeAttachment.findFirst({
        where: { id: attachmentId, documentId: key, archivedAt: null },
        select: { fileName: true, bytes: true },
      });
      if (!row) throw new ApiError("Attachment tidak ditemukan.", 404);
      return {
        fileName: row.fileName,
        base64: Buffer.from(row.bytes).toString("base64"),
      };
    }),
  );
  router.patch(
    "/documents/:id/attachments/:attachmentId/archive",
    handler("knowledge.archive", async (db, actor, req, owner) => {
      const key = parse(() => id(req.params.id)),
        attachmentId = parse(() => id(req.params.attachmentId)),
        input = parse(() => archiveInput(req.body));
      const doc = await checkDoc(db, key, actor, owner, true);
      if (doc.archivedAt) throw new ApiError("Dokumen diarsipkan.", 409);
      const changed = await db.knowledgeAttachment.updateMany({
        where: {
          id: attachmentId,
          documentId: key,
          revision: input.expectedRevision,
          archivedAt: input.archived ? null : { not: null },
        },
        data: {
          archivedAt: input.archived ? new Date() : null,
          revision: { increment: 1 },
        },
      });
      if (changed.count !== 1)
        throw new ApiError("Attachment berubah atau tidak ditemukan.", 409);
      await audit(
        db,
        actor,
        input.archived
          ? "KNOWLEDGE_ATTACHMENT_ARCHIVE"
          : "KNOWLEDGE_ATTACHMENT_RESTORE",
        "KnowledgeDocument",
        key,
        { attachmentId, revision: input.expectedRevision + 1 },
      );
      return { id: attachmentId };
    }),
  );
  return router;
}
