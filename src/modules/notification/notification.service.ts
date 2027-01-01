import {canReadAssignedTask} from "../task/service/task-assignment-write";
import { taskAssignmentSelect, assignmentIds } from "../task/service/task-assignment-scope";
import { NotificationType, Prisma } from "@prisma/client";
import { injectable } from "tsyringe";
import { ApiError } from "../../utils/api-error";
import { PrismaService } from "../prisma/prisma.service";
import { QueryNotificationDTO } from "./dto/query-notification.dto";
import { taskDeadlineReminderWhere, taskUnreadRevision, withTaskNotificationLink } from "./task-notification-read";

interface CreateNotificationInput {
  recipientId: string;
  type: NotificationType;
  title: string;
  message: string;
  entity?: string;
  entityId?: string;
  actionUrl?: string;
  metadata?: Prisma.InputJsonValue;
}

@injectable()
export class NotificationService {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateNotificationInput, tx?: Prisma.TransactionClient) {
    const db = tx ?? this.prisma;

    return db.notification.create({
      data: {
        recipientId: data.recipientId,
        type: data.type,
        title: data.title,
        message: data.message,
        entity: data.entity ?? null,
        entityId: data.entityId ?? null,
        actionUrl: data.actionUrl ?? null,
        metadata: data.metadata,
      },
    });
  }

  async getAll(recipientId: string, query: QueryNotificationDTO) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.NotificationWhereInput = {
      recipientId,
      ...(query.isRead !== undefined && {
        isRead: query.isRead,
      }),
    };

    return this.prisma.$transaction(async tx => {
      const data = await tx.notification.findMany({
        where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: limit,
      });
      const total = await tx.notification.count({ where });
      const unreadCount = await tx.notification.count({
        where: { recipientId, isRead: false },
      });
      const revision = await taskUnreadRevision(tx, recipientId);
      return {
        data: data.map(withTaskNotificationLink),
        meta: {
          total, page, limit,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
          unreadCount,
          taskUnreadRevision: revision,
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10000, maxWait: 5000 });
  }

  async markAsRead(id: string, recipientId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: {
        id,
        recipientId,
      },
    });

    if (!notification) {
      throw new ApiError("Notification tidak ditemukan", 404);
    }

    if (notification.isRead) {
      return notification;
    }

    await this.prisma.notification.updateMany({
      where: { id, recipientId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });

    const updated = await this.prisma.notification.findFirst({
      where: { id, recipientId },
    });
    if (!updated) throw new ApiError("Notification tidak ditemukan", 404);
    return updated;
  }

  async markAllAsRead(recipientId: string) {
    await this.prisma.notification.updateMany({
      where: {
        recipientId,
        isRead: false,
      },
      data: {
        isRead: true,
        readAt: new Date(),
      },
    });

    return {
      message: "Semua notification berhasil ditandai sudah dibaca",
    };
  }

  async createTaskDueSoonNotifications() {
    const now = new Date();

    const threshold = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const tasks = await this.prisma.task.findMany({
      where: {
        assignments: {some:{}},
        dueDate: {
          gt: now,
          lte: threshold,
        },
        status: {
          not: "COMPLETED",
        },
      },
      select: {
        id: true,
        taskCode: true,
        title: true,
        projectId: true,
        assignments: taskAssignmentSelect,
        dueDate: true,
      },
    });

    let created = 0;

    for (const task of tasks) {
      if (!task.dueDate) continue;
      for(const recipientId of assignmentIds(task.assignments)){
        if(!await this.prisma.taskAssignment.findUnique({where:{taskId_userId:{taskId:task.id,userId:recipientId}}})||!await canReadAssignedTask(this.prisma,recipientId,task.id))continue;
        const existing = await this.prisma.notification.findFirst({
          where: taskDeadlineReminderWhere(recipientId, task.id, task.dueDate),
          select: {
            id: true,
          },
        });

        if (existing) continue;

        await this.prisma.notification.create({
          data: {
            recipientId,
            type: "TASK_DUE_SOON",
            title: "Deadline task mendekat",
            message: `${task.taskCode} - ${task.title} akan segera jatuh tempo`,
            entity: "Task",
            entityId: task.id,
            actionUrl: "/internal/tasks",
            metadata: {
              taskCode: task.taskCode,
              projectId: task.projectId,
              dueDate: task.dueDate.toISOString(),
            },
          },
        });

        created++;
      }
    }

    return {
      checked: tasks.length,
      created,
    };
  }

  async cleanupOldNotifications(retentionDays = 90) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    const result = await this.prisma.notification.deleteMany({
      where: {
        isRead: true,
        readAt: {
          lt: cutoffDate,
        },
      },
    });

    return {
      deleted: result.count,
    };
  }
}
