import {canReadAssignedTask} from "./task-assignment-write";
import { taskAssignedTo, taskAssignmentSelect, assignmentIds } from "./task-assignment-scope";
import { AccessScope, Prisma } from "@prisma/client";
import { inject, injectable } from "tsyringe";

import { AccessScopeService } from "../../../helpers/access-scope.service";
import { ApiError } from "../../../utils/api-error";
import { NotificationService } from "../../notification/notification.service";
import { PrismaService } from "../../prisma/prisma.service";
import { CreateTaskCommentDTO } from "../dto/create-task-comment.dto";
import { UpdateTaskCommentDTO } from "../dto/update-task-comment.dto";

import { assertReplyParent, canMutateComment, normalizeCommentText, withCommentCapabilities } from "./task-comment-thread";
import { normalizeMentionDraft, readMentions, newMentionIds, mergeMentionRecipients, type Mention } from "./comment-mentions";
import { assertMentionTargets, findMentionOptions } from "./task-mention-access";

const commentInclude = {
  user: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} satisfies Prisma.TaskCommentInclude;

@injectable()
export class TaskCommentService {
  constructor(
    @inject(PrismaService)
    private readonly prisma: PrismaService,

    @inject(AccessScopeService)
    private readonly accessScopeService: AccessScopeService,

    @inject(NotificationService)
    private readonly notificationService: NotificationService,
  ) {}

  private async buildAccessWhere(
    actorId: string,
    permission: string,
  ): Promise<Prisma.TaskWhereInput> {
    const scope = await this.accessScopeService.getPermissionScope(
      actorId,
      permission,
    );

    switch (scope) {
      case AccessScope.ALL:
        return {};

      case AccessScope.TEAM: {
        const teamMemberIds =
          await this.accessScopeService.getTeamMemberIds(actorId);

        return taskAssignedTo(teamMemberIds);
      }

      case AccessScope.PROJECT:
        return {
          project: {
            projectManagerId: actorId,
          },
        };

      case AccessScope.OWN:
        return taskAssignedTo([actorId]);

      case AccessScope.CLIENT:
      default:
        throw new ApiError(
          `Scope ${scope} belum didukung untuk resource Task`,
          403,
        );
    }
  }

  private async getAccessibleTask(
    taskId: string,
    actorId: string,
    permission: string,
  ) {
    const accessWhere = await this.buildAccessWhere(actorId, permission);

    const task = await this.prisma.task.findFirst({
      where: {
        id: taskId,
        ...accessWhere,
      },
      select: {
        id: true,
        taskCode: true,
        title: true,
        projectId: true,
        assignments: taskAssignmentSelect,
        project: {
          select: {
            projectManagerId: true,
          },
        },
      },
    });

    if (!task) {
      throw new ApiError("Task tidak ditemukan atau tidak dapat diakses", 404);
    }

    return task;
  }

  private async getCommentForMutation(
    id: string,
    actorId: string,
    permission: string,
  ) {
    const scope = await this.accessScopeService.getPermissionScope(
      actorId,
      permission,
    );

    const comment = await this.prisma.taskComment.findUnique({
      where: { id },
      include: {
        ...commentInclude,
        task: {
          select: {
            id: true,
            projectId: true,
            assignments: taskAssignmentSelect,
            project: {
              select: {
                projectManagerId: true,
              },
            },
          },
        },
      },
    });

    if (!comment) {
      throw new ApiError("Komentar tidak ditemukan", 404);
    }

    await this.getAccessibleTask(comment.taskId, actorId, "task.read");
    if (comment.deletedAt) throw new ApiError("Komentar telah dihapus.", 409);
    if (!canMutateComment(scope, actorId, comment.userId)) {
      throw new ApiError("Anda tidak memiliki izin mengubah atau menghapus komentar ini.", 403);
    }
    return comment;
  }

  async getMentionOptions(taskId: string, actorId: string, rawQuery: unknown) {
    if (rawQuery !== undefined && (typeof rawQuery !== "string" || rawQuery.length > 100)) throw new ApiError("Pencarian mention tidak valid.", 400);
    const task = await this.getAccessibleTask(taskId, actorId, "task.read");
    let canSearch = false;
    try {
      await this.getAccessibleTask(taskId, actorId, "task.comment.create");
      canSearch = true;
    } catch (error) {
      if (!(error instanceof ApiError) || ![403, 404].includes(error.status)) throw error;
    }
    if (!canSearch) {
      try {
        const scope = await this.accessScopeService.getPermissionScope(actorId, "task.comment.update");
        canSearch = scope === AccessScope.ALL || ([AccessScope.OWN, AccessScope.TEAM, AccessScope.PROJECT] as AccessScope[]).includes(scope) && Boolean(await this.prisma.taskComment.findFirst({ where: { taskId, userId: actorId, deletedAt: null }, select: { id: true } }));
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 403) throw error;
      }
    }
    if (!canSearch) throw new ApiError("Anda tidak memiliki izin mencari user untuk mention pada task ini.", 403);
    return findMentionOptions(this.prisma, task, typeof rawQuery === "string" ? rawQuery.trim() : "");
  }

  private normalizeMentions(raw: string, value: unknown): Mention[] {
    try { return normalizeMentionDraft(raw, value).mentions; }
    catch (error) { throw new ApiError(error instanceof Error ? error.message : "Mention tidak valid.", 400); }
  }

  private async notifyMention(tx: Prisma.TransactionClient, input: { userId: string; actorId: string; authorName: string; taskId: string; taskCode: string; taskTitle: string; projectId: string; commentId: string; parentCommentId: string | null }) {
    await this.notificationService.create({
      recipientId: input.userId,
      type: "TASK_COMMENTED",
      title: "Anda disebut dalam diskusi task",
      message: `${input.authorName} menyebut Anda pada ${input.taskCode} - ${input.taskTitle}`,
      entity: "Task",
      entityId: input.taskId,
      actionUrl: `/internal/tasks?q=${encodeURIComponent(input.taskCode)}`,
      metadata: { taskCode: input.taskCode, projectId: input.projectId, commentId: input.commentId, commenterId: input.actorId, parentCommentId: input.parentCommentId, mention: true },
    }, tx);
  }

  async getAll(taskId: string, actorId: string) {
    await this.getAccessibleTask(taskId, actorId, "task.read");

    const comments = await this.prisma.taskComment.findMany({
      where: { taskId },
      include: commentInclude,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return withCommentCapabilities(comments, actorId, this.accessScopeService);
  }

  async create(taskId: string, actorId: string, dto: CreateTaskCommentDTO) {
    const text = normalizeCommentText(dto.comment);
    const mentions = this.normalizeMentions(dto.comment, dto.mentions === undefined ? [] : dto.mentions);
    await this.getAccessibleTask(taskId, actorId, "task.read");
    const task = await this.getAccessibleTask(
      taskId,
      actorId,
      "task.comment.create",
    );

    return this.prisma.$transaction(async (tx) => {
      const parentCommentId = dto.parentCommentId ?? null;
      if (parentCommentId !== null) {
        // Serialize reply creation with deletion of the same parent.
        await tx.$queryRaw`SELECT "id" FROM "TaskComment" WHERE "id" = ${parentCommentId} AND "taskId" = ${taskId} FOR UPDATE`;
        const parent = await tx.taskComment.findFirst({
          where: { id: parentCommentId, taskId },
          select: { taskId: true, parentCommentId: true, deletedAt: true },
        });
        assertReplyParent(parent, taskId);
      }
      if (mentions.length) {
        const currentTask = await tx.task.findUnique({ where: { id: taskId }, select: { assignments: taskAssignmentSelect, project: { select: { projectManagerId: true } } } });
        if (!currentTask) throw new ApiError("Task tidak ditemukan.", 404);
        await assertMentionTargets(tx, currentTask, [], mentions);
      }
      const comment = await tx.taskComment.create({
        data: {
          taskId,
          userId: actorId,
          comment: text,
          mentions: mentions as unknown as Prisma.InputJsonValue,
          parentCommentId,
        },
        include: commentInclude,
      });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "COMMENT_CREATE",
          entity: "Task",
          entityId: taskId,
          details: {
            type: "COMMENT",
            commentId: comment.id,
            parentCommentId: comment.parentCommentId,
            comment: comment.comment,
            mentionUserIds: [...new Set(mentions.map(m => m.userId))],
          },
        },
      });

      const recipients = new Set<string>();
      const live=await tx.task.findUniqueOrThrow({where:{id:taskId},select:{assignments:taskAssignmentSelect}});

      for(const userId of assignmentIds(live.assignments))if(userId!==actorId)recipients.add(userId);

      if (
        task.project.projectManagerId &&
        task.project.projectManagerId !== actorId
      ) {
        recipients.add(task.project.projectManagerId);
      }

      const mentionIds = newMentionIds([], mentions, actorId);
      for (const { userId: recipientId, mentioned } of mergeMentionRecipients([...recipients], mentionIds, actorId)) {
        if(!await canReadAssignedTask(tx,recipientId,task.id))continue;
        if (mentioned) {
          await this.notifyMention(tx, { userId: recipientId, actorId, authorName: comment.user.name, taskId: task.id, taskCode: task.taskCode, taskTitle: task.title, projectId: task.projectId, commentId: comment.id, parentCommentId: comment.parentCommentId });
          continue;
        }
        await this.notificationService.create(
          {
            recipientId,
            type: "TASK_COMMENTED",
            title: "Komentar baru pada task",
            message: `${comment.user.name} mengomentari ${task.taskCode} - ${task.title}`,
            entity: "Task",
            entityId: task.id,
            actionUrl: "/internal/tasks",
            metadata: {
              taskCode: task.taskCode,
              projectId: task.projectId,
              commentId: comment.id,
              commenterId: actorId,
              parentCommentId: comment.parentCommentId,
            },
          },
          tx,
        );
      }

      return comment;
    });
  }
  async update(id: string, actorId: string, dto: UpdateTaskCommentDTO) {
    const text = normalizeCommentText(dto.comment);
    await this.getCommentForMutation(id, actorId, "task.comment.update");

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TaskComment" WHERE "id" = ${id} FOR UPDATE`;
      const existing = await tx.taskComment.findUnique({ where: { id } });
      if (!existing || existing.deletedAt) throw new ApiError("Komentar telah dihapus.", 409);
      if (dto.expectedUpdatedAt !== undefined) {
        if (typeof dto.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(dto.expectedUpdatedAt))) throw new ApiError("Versi komentar tidak valid.", 400);
        if (Date.parse(dto.expectedUpdatedAt) !== existing.updatedAt.getTime()) throw new ApiError("Komentar telah berubah. Muat ulang sebelum menyimpan.", 409);
      }
      const previous = readMentions(existing.comment, existing.mentions);
      // Legacy clients preserve metadata on no-op edits, otherwise clear stale offsets.
      const mentions = dto.mentions === undefined ? (existing.comment === text ? previous : []) : this.normalizeMentions(dto.comment, dto.mentions);
      const currentTask = await tx.task.findUnique({ where: { id: existing.taskId }, select: { id: true, taskCode: true, title: true, projectId: true, assignments: taskAssignmentSelect, project: { select: { projectManagerId: true } } } });
      if (!currentTask) throw new ApiError("Task tidak ditemukan.", 404);
      await assertMentionTargets(tx, currentTask, previous, mentions);
      const comment = await tx.taskComment.update({
        where: {
          id,
        },
        data: {
          comment: text,
          mentions: mentions as unknown as Prisma.InputJsonValue,
        },
        include: commentInclude,
      });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "COMMENT_UPDATE",
          entity: "Task",
          entityId: comment.taskId,
          details: {
            type: "COMMENT",
            commentId: comment.id,
            parentCommentId: comment.parentCommentId,
            before: {
              comment: existing.comment,
              mentionUserIds: [...new Set(previous.map(m => m.userId))],
            },
            after: {
              comment: comment.comment,
              mentionUserIds: [...new Set(mentions.map(m => m.userId))],
            },
          },
        },
      });

      const newRecipients = newMentionIds(previous, mentions, actorId);
      if (newRecipients.length) {
        const actor = await tx.user.findUnique({ where: { id: actorId }, select: { name: true } });
        for (const userId of newRecipients) {
          await this.notifyMention(tx, { userId, actorId, authorName: actor?.name ?? "Anggota tim", taskId: currentTask.id, taskCode: currentTask.taskCode, taskTitle: currentTask.title, projectId: currentTask.projectId, commentId: comment.id, parentCommentId: comment.parentCommentId });
        }
      }
      return comment;
    });
  }

  async delete(id: string, actorId: string) {
    await this.getCommentForMutation(id, actorId, "task.comment.delete");

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TaskComment" WHERE "id" = ${id} FOR UPDATE`;
      const comment = await tx.taskComment.findUnique({ where: { id } });
      if (!comment || comment.deletedAt) throw new ApiError("Komentar telah dihapus.", 409);
      const hasReplies = !comment.parentCommentId && (await tx.taskComment.count({ where: { parentCommentId: id } })) > 0;
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "COMMENT_DELETE",
          entity: "Task",
          entityId: comment.taskId,
          details: {
            type: "COMMENT",
            commentId: comment.id,
            parentCommentId: comment.parentCommentId,
            retainedThread: hasReplies,
            comment: comment.comment,
          },
        },
      });

      if (hasReplies) {
        await tx.taskComment.update({ where: { id }, data: { comment: "", mentions: Prisma.DbNull, deletedAt: new Date() } });
      } else {
        await tx.taskComment.delete({ where: { id } });
      }

      return {
        message: "Komentar berhasil dihapus",
      };
    });
  }
}
