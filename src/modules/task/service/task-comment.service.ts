import { AccessScope, Prisma } from "@prisma/client";
import { inject, injectable } from "tsyringe";

import { AccessScopeService } from "../../../helpers/access-scope.service";
import { ApiError } from "../../../utils/api-error";
import { NotificationService } from "../../notification/notification.service";
import { PrismaService } from "../../prisma/prisma.service";
import { CreateTaskCommentDTO } from "../dto/create-task-comment.dto";
import { UpdateTaskCommentDTO } from "../dto/update-task-comment.dto";

import { assertReplyParent, canMutateComment, normalizeCommentText, withCommentCapabilities } from "./task-comment-thread";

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

        return {
          assigneeId: {
            in: teamMemberIds,
          },
        };
      }

      case AccessScope.PROJECT:
        return {
          project: {
            projectManagerId: actorId,
          },
        };

      case AccessScope.OWN:
        return {
          assigneeId: actorId,
        };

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
        assigneeId: true,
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
            assigneeId: true,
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
      const comment = await tx.taskComment.create({
        data: {
          taskId,
          userId: actorId,
          comment: text,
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
          },
        },
      });

      const recipients = new Set<string>();

      if (task.assigneeId && task.assigneeId !== actorId) {
        recipients.add(task.assigneeId);
      }

      if (
        task.project.projectManagerId &&
        task.project.projectManagerId !== actorId
      ) {
        recipients.add(task.project.projectManagerId);
      }

      for (const recipientId of recipients) {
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
      const comment = await tx.taskComment.update({
        where: {
          id,
        },
        data: {
          comment: text,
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
            },
            after: {
              comment: comment.comment,
            },
          },
        },
      });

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
        await tx.taskComment.update({ where: { id }, data: { comment: "", deletedAt: new Date() } });
      } else {
        await tx.taskComment.delete({ where: { id } });
      }

      return {
        message: "Komentar berhasil dihapus",
      };
    });
  }
}
