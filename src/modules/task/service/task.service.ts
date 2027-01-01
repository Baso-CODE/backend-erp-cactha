import { taskAssignedTo, taskAssignmentSelect, taskAssignmentWithUserSelect, assignmentIds } from "./task-assignment-scope";
import { resolveAssigneeInput, sameAssigneeSet, addedAssigneeIds } from "./task-assignment-write-contract";
import { replaceTaskAssignments, assertNewAssigneesReachable, canReadAssignedTask } from "./task-assignment-write";
import { AccessScope, Priority, Prisma, TaskStatus } from "@prisma/client";
import { parseTaskDuplicateRequest, duplicateBriefNode, duplicateCustomValue, matchesDuplicateAudit } from "./task-duplicate-contract";
import { assertDependencyTransition } from "./dependency-status-guard";
import { captureInitialBrief, captureBriefEdit } from "./brief-history";
import { beginAutomationCapture, finishAutomationCapture, captureAutomationCreated } from "./automation-events";
import { recurringProvenance } from "./recurring-schedules";
import { publicTaskAuditDetails } from "./recurring-execution-contract";
import { attachDependencySummaries } from "./task-dependencies";
import { listTaskSavedViews, saveTaskSavedView, deleteTaskSavedView } from "./task-saved-views";
import { listTaskTemplates, getTaskTemplate, saveTaskTemplate, readTemplateForCreate } from "./task-templates";
import { templateSelection, templateRequirements } from "./task-template-contract";
import { inject, injectable } from "tsyringe";
import { AccessScopeService } from "../../../helpers/access-scope.service";
import { getDashboardDateRange } from "../../../helpers/dashboard-date.helper";
import { ApiError } from "../../../utils/api-error";
import { NotificationService } from "../../notification/notification.service";
import {
  attachTaskUnreadCounts,
  getTaskNotificationSnapshot,
  markTaskNotificationSnapshotRead,
  parseTaskReadSnapshot,
  taskUnreadCounts,
  taskUnreadOnlyWhere,
  TaskUnreadLimitError,
  validTaskNoticeId,
  withTaskUnreadCount,
} from "../../notification/task-notification-read";
import { PrismaService } from "../../prisma/prisma.service";
import { UserEligibilityService } from "../../rbac/user-eligibility.service";
import { CreateTaskDTO } from "../dto/create-task.dto";
import { MoveTaskDTO } from "../dto/move-task.dto";
import { QueryTaskDTO, SortOrder, TaskSortBy } from "../dto/query-task.dto";
import { executeBulkTaskRequest, type BulkTaskRequest } from "../dto/bulk-task-request";
import { UpdateTaskDTO } from "../dto/update-task.dto";

import { assertTaskBriefVersion, normalizeTaskBrief, normalizeTaskReferences } from "./task-brief";
import { normalizeBriefDocument, briefImageIds, assertBriefImageAttachments } from "./brief-document";

import { clientReadWhere, taskClientFilter } from "./task-client-filter";
import { timelineReadScope } from "./task-timeline";
import { requireGlobalAllocation, assertAllocationTarget } from "./task-resource-allocation";

import { withCommentCapabilities } from "./task-comment-thread";
import { readCustomFields, readCustomValues, writeCustomField, customFieldPeople, writeCustomValues, lockCustomFields } from "./task-custom-fields";
import { customQueryPlan, customSortedIds, customListInclude } from "./custom-field-query";
import { calendarRangeConstraint } from "./calendar-contract";
import { calendarUnscheduledConstraint, validateCalendarQueueQuery } from "./calendar-queue-contract";
import { activePublicationField, calendarStatusSummary, normalizePublicationOnCreate, validateCalendarSummaryQuery } from "./calendar-planning-contract";

const taskInclude = {
  assignments: taskAssignmentWithUserSelect,
  recurringOccurrence: { select: { scheduledFor: true } },
  project: {
    select: {
      id: true,
      projectCode: true,
      name: true,
      projectManagerId: true,
    },
  },
  workflowInstance: {
    select: {
      id: true,
      status: true,
      currentStepKey: true,
    },
  },
  assignee: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  parentTask: {
    select: {
      id: true,
      taskCode: true,
      title: true,
    },
  },
  _count: {
    select: {
      subtasks: true,
      checklists: true,
      comments: { where: { deletedAt: null } },
      attachments: true,
    },
  },
} satisfies Prisma.TaskInclude;

const taskDetailInclude = {
  assignments: taskAssignmentWithUserSelect,
  recurringOccurrence: { select: { scheduledFor: true } },
  project: {
    select: {
      id: true,
      projectCode: true,
      name: true,
      projectManagerId: true,
    },
  },
  workflowInstance: {
    select: {
      id: true,
      status: true,
      currentStepKey: true,
      workflowTemplateId: true,
    },
  },
  assignee: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  parentTask: {
    select: {
      id: true,
      taskCode: true,
      title: true,
      status: true,
    },
  },
  subtasks: {
    select: {
      id: true,
      taskCode: true,
      title: true,
      status: true,
      priority: true,
      position: true,
      startDate: true,
      dueDate: true,
      assignments: taskAssignmentWithUserSelect,
      assignee: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      _count: {
        select: {
          subtasks: true,
          checklists: true,
        },
      },
    },
    orderBy: [
      {
        position: "asc",
      },
      {
        createdAt: "asc",
      },
    ],
  },
  checklists: {
    orderBy: [
      {
        position: "asc",
      },
      {
        createdAt: "asc",
      },
    ],
  },
  comments: {
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  attachments: true,
  _count: {
    select: {
      subtasks: true,
      checklists: true,
      comments: { where: { deletedAt: null } },
      attachments: true,
    },
  },
} satisfies Prisma.TaskInclude;

@injectable()
export class TaskService {
  constructor(
    @inject(PrismaService)
    private readonly prisma: PrismaService,

    @inject(AccessScopeService)
    private readonly accessScopeService: AccessScopeService,

    @inject(NotificationService)
    private readonly notificationService: NotificationService,

    @inject(UserEligibilityService)
    private readonly userEligibilityService: UserEligibilityService,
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
    id: string,
    actorId: string,
    permission: string,
  ) {
    const accessWhere = await this.buildAccessWhere(actorId, permission);

    const task = await this.prisma.task.findFirst({
      where: {
        id,
        ...accessWhere,
      },
      include: taskInclude,
    });

    if (!task) {
      throw new ApiError("Task tidak ditemukan atau tidak dapat diakses", 404);
    }

    return task;
  }

  private async assertProjectTaskScope(
    actorId: string,
    projectManagerId: string,
    permission: string,
  ): Promise<void> {
    const scope = await this.accessScopeService.getPermissionScope(
      actorId,
      permission,
    );

    switch (scope) {
      case AccessScope.ALL:
        return;

      case AccessScope.OWN:
      case AccessScope.PROJECT:
        if (projectManagerId === actorId) {
          return;
        }
        break;

      case AccessScope.TEAM: {
        const teamMemberIds =
          await this.accessScopeService.getTeamMemberIds(actorId);

        if (teamMemberIds.includes(projectManagerId)) {
          return;
        }
        break;
      }
    }

    throw new ApiError(
      "Anda tidak memiliki akses untuk melakukan aksi ini pada project tersebut",
      403,
    );
  }

  private normalizeTaskTitle(value: unknown): string {
    if (typeof value !== "string") {
      throw new ApiError("Judul task wajib diisi", 400);
    }

    const title = value.trim();

    if (title.length < 2 || title.length > 200) {
      throw new ApiError(
        "Judul task harus memiliki 2 hingga 200 karakter",
        400,
      );
    }

    return title;
  }

  private validateDates(startDate?: Date | null, dueDate?: Date | null) {
    if (startDate && dueDate && dueDate < startDate) {
      throw new ApiError("Due date tidak boleh sebelum start date", 400);
    }
  }

  private async validateProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        projectManagerId: true,
        status: true,
      },
    });

    if (!project) {
      throw new ApiError("Project tidak ditemukan", 404);
    }

    return project;
  }

  private async validateWorkflowInstance(
    workflowInstanceId: string,
    projectId: string,
  ) {
    const workflow = await this.prisma.workflowInstance.findUnique({
      where: { id: workflowInstanceId },
      select: {
        id: true,
        projectService: {
          select: {
            projectId: true,
          },
        },
      },
    });

    if (!workflow) {
      throw new ApiError("Workflow instance tidak ditemukan", 404);
    }

    if (workflow.projectService.projectId !== projectId) {
      throw new ApiError(
        "Workflow instance tidak berasal dari project yang sama",
        400,
      );
    }

    return workflow;
  }

  private requestedAssignees(dto:{assigneeIds?:unknown;assigneeId?:unknown},current:readonly string[]=[]){
    try{return resolveAssigneeInput(dto,current);}
    catch(e){throw new ApiError(e instanceof Error?e.message:"Assignee tidak valid.",400);}
  }
  private async validateAssignee(assigneeId: string) {
    return this.userEligibilityService.validateUserEligibility(assigneeId, {
      permissions: ["task.read", "task.update"],
    });
  }

  private async validateParentTask(
    parentTaskId: string,
    projectId: string,
    currentTaskId?: string,
  ) {
    if (currentTaskId && parentTaskId === currentTaskId) {
      throw new ApiError(
        "Task tidak dapat menjadi parent dirinya sendiri",
        400,
      );
    }

    const parent = await this.prisma.task.findUnique({
      where: { id: parentTaskId },
      select: {
        id: true,
        projectId: true,
        parentTaskId: true,
      },
    });

    if (!parent) {
      throw new ApiError("Parent task tidak ditemukan", 404);
    }

    if (parent.projectId !== projectId) {
      throw new ApiError(
        "Parent task harus berada pada project yang sama",
        400,
      );
    }

    if (currentTaskId) {
      let cursor: string | null = parent.parentTaskId;
      const visited = new Set<string>();

      while (cursor) {
        if (cursor === currentTaskId) {
          throw new ApiError(
            "Relasi parent task akan menyebabkan circular dependency",
            400,
          );
        }

        if (visited.has(cursor)) {
          throw new ApiError(
            "Struktur subtask tidak valid karena terdapat circular dependency",
            400,
          );
        }

        visited.add(cursor);

        const ancestor = await this.prisma.task.findUnique({
          where: { id: cursor },
          select: {
            parentTaskId: true,
          },
        });

        if (!ancestor) {
          break;
        }

        cursor = ancestor.parentTaskId;
      }
    }

    return parent;
  }

  private async lockTaskProject(
    tx: Prisma.TransactionClient,
    projectId: string,
  ) {
    const projects = await tx.$queryRaw<
      { id: string; projectManagerId: string }[]
    >`
    SELECT "id", "projectManagerId"
    FROM "Project"
    WHERE "id" = ${projectId}
    FOR UPDATE
  `;

    const project = projects[0];

    if (!project) {
      throw new ApiError("Project tidak ditemukan", 404);
    }

    return project;
  }

  private async assertTaskUnchanged(
    tx: Prisma.TransactionClient,
    task: {
      id: string;
      projectId: string;
      updatedAt: Date;
    },
  ) {
    const current = await tx.task.findUnique({
      where: {
        id: task.id,
      },
      select: {
        projectId: true,
        updatedAt: true,
      },
    });

    if (
      !current ||
      current.projectId !== task.projectId ||
      current.updatedAt.getTime() !== task.updatedAt.getTime()
    ) {
      throw new ApiError(
        "Task telah berubah. Muat ulang data dan coba kembali.",
        409,
      );
    }
  }

  private async getNextTaskPosition(
    tx: Prisma.TransactionClient,
    projectId: string,
    status: TaskStatus,
    excludeTaskId?: string,
  ): Promise<number> {
    const lastTask = await tx.task.findFirst({
      where: {
        projectId,
        status,

        ...(excludeTaskId && {
          id: {
            not: excludeTaskId,
          },
        }),
      },

      orderBy: [{ position: "desc" }, { id: "desc" }],

      select: {
        position: true,
      },
    });

    const lastPosition = lastTask?.position ?? 0;
    const nextPosition = lastPosition + 1024;

    if (!Number.isFinite(nextPosition) || nextPosition <= lastPosition) {
      throw new ApiError("Posisi task perlu dinormalisasi.", 409);
    }

    return nextPosition;
  }

  private buildTaskOrderBy(
    sortBy: TaskSortBy,
    sortOrder: SortOrder,
  ): Prisma.TaskOrderByWithRelationInput[] {
    switch (sortBy) {
      case TaskSortBy.DUE_DATE:
        return [{ dueDate: sortOrder }, { createdAt: "desc" }, { id: "asc" }];

      case TaskSortBy.POSITION:
        return [{ position: sortOrder }, { createdAt: "asc" }, { id: "asc" }];

      case TaskSortBy.PRIORITY:
        return [{ priority: sortOrder }, { id: "asc" }];

      case TaskSortBy.CREATED_AT:
      default:
        return [{ createdAt: sortOrder }, { id: "asc" }];
    }
  }

  async getOverview(actorId: string) {
    const accessWhere = await this.buildAccessWhere(actorId, "task.read");

    const { todayStart, upcomingEnd, timezone } = getDashboardDateRange();

    const openWhere: Prisma.TaskWhereInput = {
      AND: [
        accessWhere,
        {
          status: {
            not: TaskStatus.COMPLETED,
          },
        },
      ],
    };

    const overdueWhere: Prisma.TaskWhereInput = {
      AND: [
        openWhere,
        {
          dueDate: {
            lt: todayStart,
          },
        },
      ],
    };

    const upcomingWhere: Prisma.TaskWhereInput = {
      AND: [
        openWhere,
        {
          dueDate: {
            gte: todayStart,
            lt: upcomingEnd,
          },
        },
      ],
    };

    const myTasksWhere: Prisma.TaskWhereInput = {
      AND: [
        openWhere,
        taskAssignedTo([actorId]),
      ],
    };

    const overviewSelect = {
      assignments: taskAssignmentWithUserSelect,
      id: true,
      taskCode: true,
      title: true,
      status: true,
      priority: true,
      dueDate: true,
      createdAt: true,

      project: {
        select: {
          id: true,
          name: true,
          projectCode: true,
        },
      },

      assignee: {
        select: {
          id: true,
          name: true,
        },
      },
    } satisfies Prisma.TaskSelect;

    const groupedQuery = this.prisma.task.groupBy({
      by: ["status"],
      where: accessWhere,
      orderBy: {
        status: "asc",
      },
      _count: {
        _all: true,
      },
    });

    const [
      grouped,
      recentTasks,
      overdueCount,
      upcomingCount,
      upcomingTasks,
      myTasksCount,
      myTasks,
    ] = await this.prisma.$transaction(
      [
        groupedQuery,

        this.prisma.task.findMany({
          where: accessWhere,
          select: overviewSelect,
          orderBy: [{ createdAt: "desc" }, { id: "asc" }],
          take: 5,
        }),

        this.prisma.task.count({
          where: overdueWhere,
        }),

        this.prisma.task.count({
          where: upcomingWhere,
        }),

        this.prisma.task.findMany({
          where: upcomingWhere,
          select: overviewSelect,
          orderBy: [{ dueDate: "asc" }, { id: "asc" }],
          take: 5,
        }),

        this.prisma.task.count({
          where: myTasksWhere,
        }),

        this.prisma.task.findMany({
          where: myTasksWhere,
          select: overviewSelect,
          orderBy: [
            {
              dueDate: {
                sort: "asc",
                nulls: "last",
              },
            },
            { createdAt: "desc" },
            { id: "asc" },
          ],
          take: 5,
        }),
      ],
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      },
    );

    const counts: Record<TaskStatus, number> = {
      TODO: 0,
      IN_PROGRESS: 0,
      REVIEW: 0,
      BLOCKED: 0,
      COMPLETED: 0,
    };

    for (const item of grouped) {
      counts[item.status] = item._count._all;
    }

    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);

    const openCount = total - counts.COMPLETED;
    const unread = await taskUnreadCounts(
      this.prisma, actorId, [...recentTasks, ...upcomingTasks, ...myTasks].map(task => task.id),
    );

    return {
      timezone,

      summary: {
        total,
        openCount,
        completedCount: counts.COMPLETED,
        blockedCount: counts.BLOCKED,
        overdueCount,
        upcomingCount,
        myTasksCount,
        completionRate:
          total > 0 ? Math.round((counts.COMPLETED / total) * 100) : null,
      },

      counts,
      recentTasks: recentTasks.map(task => withTaskUnreadCount(task, unread)),
      upcomingTasks: upcomingTasks.map(task => withTaskUnreadCount(task, unread)),
      myTasks: myTasks.map(task => withTaskUnreadCount(task, unread)),

      period: {
        todayStart,
        upcomingEndExclusive: upcomingEnd,
      },
    };
  }

  private async getTaskClientReadWhere(actorId: string): Promise<Prisma.ClientWhereInput> {
    const scope = await this.accessScopeService.getPermissionScope(actorId, "client.read");
    const teamIds = scope === AccessScope.TEAM
      ? await this.accessScopeService.getTeamMemberIds(actorId) : [];
    return clientReadWhere(scope, actorId, teamIds);
  }

  async getClientOptions(actorId: string) {
    await this.buildAccessWhere(actorId, "task.read");
    const where = await this.getTaskClientReadWhere(actorId);
    return this.prisma.client.findMany({
      where,
      select: { id: true, companyName: true },
      orderBy: [{ companyName: "asc" }, { id: "asc" }],
    });
  }

  async getTaskTemplates(actorId:string) {
    await this.buildAccessWhere(actorId,"task.read");
    return listTaskTemplates(this.prisma,await this.canManageCustomFields(actorId));
  }
  async getTaskTemplate(actorId:string,templateId:string) {
    await this.buildAccessWhere(actorId,"task.read");
    return getTaskTemplate(this.prisma,await this.canManageCustomFields(actorId),templateId);
  }
  async saveTaskTemplate(actorId:string,body:unknown,templateId?:string) {
    await this.buildAccessWhere(actorId,"task.read");
    if(!(await this.canManageCustomFields(actorId)))throw new ApiError("Template membutuhkan task.manage scope ALL.",403);
    return saveTaskTemplate(this.prisma,actorId,body,templateId);
  }
  async getSavedViews(actorId:string) { return listTaskSavedViews(this.prisma,this.accessScopeService,actorId); }
  async saveSavedView(actorId:string,body:unknown,viewId?:string) { return saveTaskSavedView(this.prisma,this.accessScopeService,actorId,body,viewId); }
  async deleteSavedView(actorId:string,viewId:string,body:unknown) { return deleteTaskSavedView(this.prisma,this.accessScopeService,actorId,viewId,body); }

  async getAll(actorId: string, query: QueryTaskDTO) {
    const {
      search,
      projectId,
      clientId,
      workflowInstanceId,
      assigneeId,
      parentTaskId,
      status,
      priority,
      sortBy = TaskSortBy.CREATED_AT,
      sortOrder = SortOrder.DESC,
      page = 1,
      limit = 20,
    } = query;

    const accessWhere = await this.buildAccessWhere(actorId, "task.read");

    const baseWhere: Prisma.TaskWhereInput = {
      AND: [accessWhere, ...(assigneeId ? [taskAssignedTo([assigneeId])] : []), ...(clientId ? [taskClientFilter(clientId, await this.getTaskClientReadWhere(actorId))] : [])],

      ...(projectId && {
        projectId,
      }),

      ...(workflowInstanceId && {
        workflowInstanceId,
      }),

      ...(parentTaskId && {
        parentTaskId,
      }),

      ...(status && {
        status,
      }),

      ...(priority && {
        priority,
      }),

      ...(search && {
        OR: [
          {
            taskCode: {
              contains: search,
            },
          },
          {
            title: {
              contains: search,
            },
          },
          {
            description: {
              contains: search,
            },
          },
          {
            project: {
              name: {
                contains: search,
              },
            },
          },
          {
            assignments: {
              some: {user:{name:{contains:search}}},
            },
          },
        ],
      }),
    };

    const skip = (page - 1) * limit;

    const orderBy = this.buildTaskOrderBy(sortBy, sortOrder);

    let calendarUnscheduled: boolean;
    let calendarSummary: boolean;
    try { calendarUnscheduled = validateCalendarQueueQuery(query.calendarMonth, query.calendarUnscheduled); calendarSummary = validateCalendarSummaryQuery(query.calendarMonth, query.calendarUnscheduled, query.calendarSummary); }
    catch (error) { throw new ApiError(error instanceof Error ? error.message : "Filter kalender tidak valid.", 400); }
    if (query.unreadOnly !== undefined && query.unreadOnly !== "true") throw new ApiError("Filter unread tidak valid.", 400);
    const unreadOnly = query.unreadOnly === "true";
    return this.prisma.$transaction(async tx => {
      let where = baseWhere;
      if (unreadOnly) {
        let unreadFilter: Prisma.TaskWhereInput;
        try { unreadFilter = await taskUnreadOnlyWhere(tx, actorId); }
        catch (error) { if (error instanceof TaskUnreadLimitError) throw new ApiError(error.message, 422); throw error; }
        where = { AND: [baseWhere, unreadFilter] };
      }
      if (query.includeCustomFields === "true" || query.customFilters || query.customSortId || query.calendarMonth !== undefined || calendarUnscheduled) {
        const fields = await tx.taskCustomField.findMany({ where: { archivedAt: null } });
        let filteredWhere = where;
        if (query.calendarMonth !== undefined) {
          let constraint: ReturnType<typeof calendarRangeConstraint>;
          try { constraint = calendarRangeConstraint(query.calendarMonth, fields); }
          catch (error) { throw new ApiError(error instanceof Error ? error.message : "Bulan kalender tidak valid.", 400); }
          if (!constraint) throw new ApiError("Publication Date belum tersedia. Hubungi administrator.", 409);
          filteredWhere = { AND: [where, constraint] };
        }
        if (calendarUnscheduled) {
          const constraint = calendarUnscheduledConstraint(fields);
          if (!constraint) throw new ApiError("Publication Date belum tersedia. Hubungi administrator.", 409);
          filteredWhere = { AND: [filteredWhere, constraint] };
        }
        const plan = customQueryPlan(fields, query.customFilters, query.customSortId, query.customSortOrder ?? SortOrder.ASC, filteredWhere);
        const total = await tx.task.count({ where: plan.where });
        const ids = plan.sort ? await customSortedIds(tx, plan.where, plan.sort.id, plan.order, skip, limit) : null;
        const rows = await tx.task.findMany({
          where: ids ? { AND: [plan.where, { id: { in: ids } }] } : plan.where,
          include: { ...taskInclude, customFieldValues: customListInclude },
          omit: { briefDocument: true },
          ...(ids ? {} : { orderBy, skip, take: limit }),
        });
        const byId = new Map(rows.map(row => [row.id, row]));
        const data = ids ? ids.flatMap(id => { const row = byId.get(id); return row ? [row] : []; }) : rows;
        let summary: ReturnType<typeof calendarStatusSummary> | undefined;
        if(calendarSummary){
          const queueConstraint=calendarUnscheduledConstraint(fields);
          if(!queueConstraint)throw new ApiError("Publication Date belum tersedia. Hubungi administrator.",409);
          const queuePlan=customQueryPlan(fields,query.customFilters,undefined,SortOrder.ASC,{AND:[where,queueConstraint]});
          const statusRows=await tx.task.groupBy({by:["status"],where:plan.where,_count:{_all:true}});
          const unscheduled=await tx.task.count({where:queuePlan.where});
          summary=calendarStatusSummary(statusRows,total,unscheduled);
        }
        const annotated = await attachDependencySummaries(tx, actorId, data);
        return { data: await attachTaskUnreadCounts(tx, actorId, annotated), meta: { total, page, limit, unreadOnly, totalPages: total === 0 ? 0 : Math.ceil(total / limit), ...(summary?{calendarSummary:summary}:{}) } };
      }

      const data = await tx.task.findMany({
        where,
        include: taskInclude,
        omit: { briefDocument: true },
        orderBy,
        skip,
        take: limit,
      });
      const total = await tx.task.count({ where });
      return {
        data: await attachTaskUnreadCounts(
          tx, actorId, await attachDependencySummaries(tx, actorId, data),
        ),
        meta: {
          total,
          page,
          limit,
          unreadOnly,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10000, maxWait: 5000 });
  }

  private async canManageCustomFields(actorId: string) {
    try { return (await this.accessScopeService.getPermissionScope(actorId, "task.manage")) === AccessScope.ALL; }
    catch (error) { if (error instanceof ApiError && error.status === 403) return false; throw error; }
  }

  async getCustomFieldCatalog(actorId: string) {
    await this.buildAccessWhere(actorId, "task.read");
    const canManage = await this.canManageCustomFields(actorId);
    return { canManage, fields: await readCustomFields(this.prisma, canManage) };
  }

  async saveCustomField(actorId: string, body: unknown, fieldId?: string) {
    await this.buildAccessWhere(actorId, "task.read");
    if (!(await this.canManageCustomFields(actorId))) throw new ApiError("Pengelolaan field membutuhkan task.manage dengan scope ALL.", 403);
    return writeCustomField(this.prisma, actorId, body, fieldId);
  }

  async getTaskCustomFields(taskId: string, actorId: string) {
    const task = await this.getAccessibleTask(taskId, actorId, "task.read");
    const catalog = await this.getCustomFieldCatalog(actorId);
    let canEdit = false;
    try { await this.getAccessibleTask(taskId, actorId, "task.update"); canEdit = true; }
    catch (error) { if (!(error instanceof ApiError) || ![403,404].includes(error.status)) throw error; }
    return { ...catalog, canEdit, updatedAt: task.updatedAt, values: await readCustomValues(this.prisma, taskId) };
  }

  async getCustomFieldPeople(taskId: string, actorId: string, query: unknown) {
    await this.getAccessibleTask(taskId, actorId, "task.read");
    const task = await this.getAccessibleTask(taskId, actorId, "task.update");
    return customFieldPeople(this.prisma, task, query);
  }

  async saveTaskCustomFields(taskId: string, actorId: string, body: unknown) {
    await this.getAccessibleTask(taskId, actorId, "task.read");
    const task = await this.getAccessibleTask(taskId, actorId, "task.update");
    return this.prisma.$transaction(async tx => {
      await lockCustomFields(tx);
      await this.lockTaskProject(tx, task.projectId);
      await this.assertTaskUnchanged(tx, task);
      const automationCapture = await beginAutomationCapture(tx, task);
      const result = await writeCustomValues(tx, actorId, task, body);
      await finishAutomationCapture(tx, task.id, actorId, automationCapture);
      return result;
    });
  }

  async getById(id: string, actorId: string) {
    const accessWhere = await this.buildAccessWhere(actorId, "task.read");

    const { task, readState } = await this.prisma.$transaction(async tx => {
      const task = await tx.task.findFirst({
        where: { id, ...accessWhere },
        include: taskDetailInclude,
      });
      if (!task) {
        throw new ApiError("Task tidak ditemukan atau tidak dapat diakses", 404);
      }
      const readState = await getTaskNotificationSnapshot(tx, actorId, task.id);
      return { task, readState };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10000, maxWait: 5000 });

    let canEditBrief = false;
    try {
      const updateWhere = await this.buildAccessWhere(actorId, "task.update");
      canEditBrief = Boolean(await this.prisma.task.findFirst({
        where: { AND: [{ id }, updateWhere] }, select: { id: true },
      }));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 403) throw error;
    }
    let canCreateComments = false;
    try {
      const createWhere = await this.buildAccessWhere(actorId, "task.comment.create");
      canCreateComments = Boolean(await this.prisma.task.findFirst({
        where: { AND: [{ id }, createWhere] }, select: { id: true },
      }));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 403) throw error;
    }
    const comments = await withCommentCapabilities(task.comments, actorId, this.accessScopeService);
    const recurringSchedule = task.recurringOccurrence ? await recurringProvenance(this.prisma, actorId, task.id) : null;
    return { ...task, comments, canEditBrief, canCreateComments, supportsCommentMentions: true, recurringSchedule, ...readState };
  }

  async markNotificationSnapshotRead(id: string, actorId: string, body: unknown) {
    if (!validTaskNoticeId(id)) throw new ApiError("Task ID tidak valid.", 400);
    let notificationIds: string[];
    try {
      notificationIds = parseTaskReadSnapshot(body);
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : "Snapshot notification tidak valid.", 400);
    }

    // Re-evaluate the live internal task-read scope in the same transaction as
    // the update. No mutation of the task itself or of other recipients.
    return this.prisma.$transaction(async tx => {
      const scope = await timelineReadScope(tx, actorId, "task.read");
      const allowed = await tx.task.findFirst({
        where: { AND: [{ id }, scope] },
        select: { id: true },
      });
      if (!allowed) throw new ApiError("Task tidak ditemukan atau tidak dapat diakses", 404);
      return markTaskNotificationSnapshotRead(tx, actorId, id, notificationIds);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10000, maxWait: 5000 });
  }

  async duplicate(actorId: string, sourceId: string, raw: unknown) {
    let request: ReturnType<typeof parseTaskDuplicateRequest>;
    try { request=parseTaskDuplicateRequest(raw); }
    catch(error){throw new ApiError(error instanceof Error?error.message:"Request tidak valid.",400);}
    if(request.requestId===sourceId)throw new ApiError("Request ID tidak valid.",400);
    const visible=await this.getAccessibleTask(sourceId,actorId,"task.read");
    const readScope=await this.buildAccessWhere(actorId,"task.read");
    const updateScope=await this.buildAccessWhere(actorId,"task.update");
    await this.assertProjectTaskScope(actorId,visible.project.projectManagerId,"task.create");
    // Eligibility and permission lookups use the normal service connection, so
    // perform them before opening the write transaction.
    let checklistScope: Prisma.TaskWhereInput|null=null;
    try { checklistScope=await this.buildAccessWhere(actorId,"task.checklist.create"); }
    catch(error){if(!(error instanceof ApiError&&error.status===403))throw error;}
    const copiedIds=assignmentIds(visible.assignments);
    for(const userId of copiedIds)await this.validateAssignee(userId);
    if(copiedIds.some(userId=>userId!==actorId))await this.assertProjectTaskScope(actorId,visible.project.projectManagerId,"task.assign");

    return this.prisma.$transaction(async tx=>{
      // Same lock ordering as template and custom-field writes.
      await lockCustomFields(tx);
      const project=await this.lockTaskProject(tx,visible.projectId);
      if(project.projectManagerId!==visible.project.projectManagerId)throw new ApiError("Project telah berubah. Muat ulang.",409);
      const source=await tx.task.findFirst({
        where:{AND:[{id:sourceId,projectId:visible.projectId},readScope]},
        include:{
          assignments:taskAssignmentSelect,
          checklists:{orderBy:[{position:"asc"},{id:"asc"}],take:501},
          customFieldValues:{where:{field:{archivedAt:null}},include:{field:{select:{type:true}}},take:101},
        },
      });
      if(!source)throw new ApiError("Task tidak ditemukan atau tidak dapat diakses",404);
      // A retry with the same request ID returns the previously created task,
      // never a second clone. Verify provenance and current access.
      const existing=await tx.task.findUnique({where:{id:request.requestId},select:{id:true}});
      const prior=await tx.auditLog.findFirst({where:{entity:"Task",entityId:request.requestId,action:"CREATE",userId:actorId},select:{details:true},orderBy:{createdAt:"desc"}});
      if(existing||prior){
        if(!existing||!matchesDuplicateAudit(prior?.details,sourceId,request))throw new ApiError("Request duplicate sudah digunakan.",409);
        const result=await tx.task.findFirst({where:{AND:[{id:request.requestId,projectId:source.projectId},readScope,updateScope]},include:taskInclude});
        if(!result)throw new ApiError("Duplicate sebelumnya tidak dapat diakses.",409);
        return result;
      }
      assertTaskBriefVersion(request.expectedUpdatedAt,source.updatedAt);
      if(!sameAssigneeSet(assignmentIds(source.assignments),copiedIds))throw new ApiError("Assignee telah berubah. Muat ulang.",409);
      if(source.checklists.length>500||source.customFieldValues.length>100)throw new ApiError("Task melebihi batas duplicate (500 checklist / 100 properties).",400);
      if(source.checklists.length&&!checklistScope)throw new ApiError("Akses membuat checklist tidak mencukupi.",403);
      let brief=source.brief;
      let document: ReturnType<typeof normalizeBriefDocument>["document"]=null;
      try {
        if(source.briefDocument!==null){
          const original=normalizeBriefDocument(source.briefDocument).document;
          if(original){
            const copied=normalizeBriefDocument(duplicateBriefNode(original,request.omitBriefImages));
            document=copied.document;
            brief=copied.plain;
          }else brief=null;
        }
      }catch(error){throw new ApiError(error instanceof Error?error.message:"Brief tidak valid.",400);}
      const counter=await tx.counter.upsert({where:{key:"TASK"},update:{value:{increment:1}},create:{key:"TASK",value:1}});
      let task=await tx.task.create({
        data:{
          id:request.requestId,
          taskCode:`TASK-${String(counter.value).padStart(6,"0")}`,
          title:request.title,
          description:source.description,
          brief:normalizeTaskBrief(brief),
          ...(document?{briefDocument:document as unknown as Prisma.InputJsonValue}:{}),
          referenceUrls:normalizeTaskReferences(source.referenceUrls),
          projectId:source.projectId,assigneeId:null,
          status:TaskStatus.TODO,priority:source.priority,
          position:await this.getNextTaskPosition(tx,source.projectId,TaskStatus.TODO),
          startDate:null,dueDate:null,workflowInstanceId:null,parentTaskId:null,
        },include:taskInclude,
      });
      await replaceTaskAssignments(tx,task.id,copiedIds);
      await assertNewAssigneesReachable(tx,task.id,copiedIds);
      task=await tx.task.findUniqueOrThrow({where:{id:task.id},include:taskInclude});
      for(const scope of [readScope,updateScope,...(source.checklists.length&&checklistScope?[checklistScope]:[])]){
        if(!(await tx.task.findFirst({where:{AND:[{id:task.id},scope]},select:{id:true}})))throw new ApiError("Akses duplicate atau checklist tidak mencukupi.",403);
      }
      if(source.checklists.length)await tx.taskChecklist.createMany({data:source.checklists.map((item,index)=>({taskId:task.id,description:item.description,position:index+1,isCompleted:false}))});
      if(source.customFieldValues.length)await writeCustomValues(tx,actorId,task,{
        expectedUpdatedAt:task.updatedAt.toISOString(),
        values:source.customFieldValues.map(v=>({fieldId:v.fieldId,value:duplicateCustomValue(v.field.type,v.value)})),
      });
      for(const recipientId of copiedIds)if(recipientId!==actorId&&await canReadAssignedTask(tx,recipientId,task.id))await this.notificationService.create({
        recipientId,type:"TASK_ASSIGNED",title:"Task baru ditugaskan",
        message:`Anda ditugaskan ke ${task.taskCode} - ${task.title}`,
        entity:"Task",entityId:task.id,actionUrl:"/internal/tasks",
        metadata:{taskCode:task.taskCode,projectId:task.projectId},
      },tx);
      await tx.auditLog.create({data:{userId:actorId,action:"CREATE",entity:"Task",entityId:task.id,details:{
        type:"TASK_DUPLICATED",taskCode:task.taskCode,title:request.title,
        projectId:task.projectId,assigneeIds:copiedIds,sourceTaskId:sourceId,
        sourceVersion:request.expectedUpdatedAt,omitBriefImages:request.omitBriefImages,
      }}});
      await captureAutomationCreated(tx,task.id,actorId);
      return tx.task.findUniqueOrThrow({where:{id:task.id},include:taskInclude});
    },{timeout:20000});
  }

  async create(actorId: string, dto: CreateTaskDTO) {
    const title = this.normalizeTaskTitle(dto.title);
    let selectedTemplate: ReturnType<typeof templateSelection>;
    try { selectedTemplate=templateSelection(dto.templateId,dto.templateVersion); }
    catch(error) { throw new ApiError(error instanceof Error?error.message:"Template tidak valid.",400); }
    const optionalScope=async(permission:string):Promise<Prisma.TaskWhereInput|null>=>{
      try{return await this.buildAccessWhere(actorId,permission);}catch(error){if(error instanceof ApiError&&error.status===403)return null;throw error;}
    };
    let publicationDate: string|undefined;
    try { publicationDate=normalizePublicationOnCreate(dto.publicationDate,selectedTemplate); }
    catch(error){throw new ApiError(error instanceof Error?error.message:"Publication Date tidak valid.",400);}
    const publicationScopes=publicationDate!==undefined?[
      await this.buildAccessWhere(actorId,"task.read"),
      await this.buildAccessWhere(actorId,"task.update"),
    ]:null;
    const templateScopes=selectedTemplate?{
      read:await this.buildAccessWhere(actorId,"task.read"),
      update:await optionalScope("task.update"),
      checklist:await optionalScope("task.checklist.create"),
    }:null;

    const project = await this.validateProject(dto.projectId);

    await this.assertProjectTaskScope(
      actorId,
      project.projectManagerId,
      "task.create",
    );

    if (dto.workflowInstanceId) {
      await this.validateWorkflowInstance(
        dto.workflowInstanceId,
        dto.projectId,
      );
    }

    const requestedIds=this.requestedAssignees(dto)??[];
    for(const userId of requestedIds)await this.validateAssignee(userId);
    if(requestedIds.some(userId=>userId!==actorId))await this.assertProjectTaskScope(actorId,project.projectManagerId,"task.assign");

    if (dto.parentTaskId) {
      await this.validateParentTask(dto.parentTaskId, dto.projectId);
    }

    this.validateDates(dto.startDate, dto.dueDate);

    return this.prisma.$transaction(async (tx) => {
      // Match existing custom-field write lock order: catalog, then project.
      if(selectedTemplate||publicationDate!==undefined)await lockCustomFields(tx);
      const template=selectedTemplate?await readTemplateForCreate(tx,selectedTemplate):null;
      const lockedProject = await this.lockTaskProject(tx, dto.projectId);

      if (lockedProject.projectManagerId !== project.projectManagerId) {
        throw new ApiError("Project telah berubah. Silakan coba kembali.", 409);
      }

      const counter = await tx.counter.upsert({
        where: {
          key: "TASK",
        },
        update: {
          value: {
            increment: 1,
          },
        },
        create: {
          key: "TASK",
          value: 1,
        },
      });

      const taskCode = `TASK-${String(counter.value).padStart(6, "0")}`;

      const position = await this.getNextTaskPosition(
        tx,
        dto.projectId,
        dto.status ?? TaskStatus.TODO,
      );

      let task = await tx.task.create({
        data: {
          taskCode,
          title,
          description: dto.description?.trim() || null,
          ...(template?{brief:normalizeBriefDocument(template.config.briefDocument).plain,referenceUrls:template.config.referenceUrls,...(template.config.briefDocument?{briefDocument:template.config.briefDocument as unknown as Prisma.InputJsonValue}:{})}:{}),
          projectId: dto.projectId,
          workflowInstanceId: dto.workflowInstanceId ?? null,
          assigneeId: null,
          parentTaskId: dto.parentTaskId ?? null,
          priority: dto.priority ?? Priority.MEDIUM,
          status: dto.status ?? TaskStatus.TODO,
          position,
          startDate: dto.startDate ?? null,
          dueDate: dto.dueDate ?? null,
        },
        include: taskInclude,
      });

      await replaceTaskAssignments(tx,task.id,requestedIds);
      await assertNewAssigneesReachable(tx,task.id,requestedIds);
      task=await tx.task.findUniqueOrThrow({where:{id:task.id},include:taskInclude});
      if(publicationDate!==undefined&&publicationScopes){
        for(const scope of publicationScopes){
          if(!(await tx.task.findFirst({where:{AND:[{id:task.id},scope]},select:{id:true}})))throw new ApiError("Akses task atau update tidak mencukupi untuk menjadwalkan publikasi.",403);
        }
        const field=activePublicationField(await tx.taskCustomField.findMany({where:{systemKey:"PUBLICATION_DATE",archivedAt:null}}));
        if(!field)throw new ApiError("Publication Date belum tersedia. Hubungi administrator.",409);
        await writeCustomValues(tx,actorId,task,{expectedUpdatedAt:task.updatedAt.toISOString(),values:[{fieldId:field.id,value:publicationDate}]});
      }
      if(template&&templateScopes){
        const requirements=templateRequirements(template.config);
        const checks=[templateScopes.read,...(requirements.update?[templateScopes.update]:[]),...(requirements.checklist?[templateScopes.checklist]:[])];
        for(const scope of checks){
          if(scope===null||!(await tx.task.findFirst({where:{AND:[{id:task.id},scope]},select:{id:true}})))throw new ApiError("Akses task, update atau checklist tidak mencukupi untuk template ini.",403);
        }
        if(template.config.checklist.length){
          await tx.taskChecklist.createMany({data:template.config.checklist.map((description,index)=>({taskId:task.id,description,position:index+1,isCompleted:false}))});
        }
        if(template.config.customValues.length){
          await writeCustomValues(tx,actorId,task,{expectedUpdatedAt:task.updatedAt.toISOString(),values:template.config.customValues});
        }
        await tx.auditLog.create({data:{userId:actorId,action:"CREATE",entity:"Task",entityId:task.id,details:{type:"TASK_TEMPLATE_APPLIED",templateId:template.id,checklistCount:template.config.checklist.length,customFieldIds:template.config.customValues.map(v=>v.fieldId)}}});
      }
      if (template) await captureInitialBrief(tx, task, actorId, "TEMPLATE");
      for(const recipientId of requestedIds)if(recipientId!==actorId&&await canReadAssignedTask(tx,recipientId,task.id)){
        await this.notificationService.create(
          {
            recipientId,
            type: "TASK_ASSIGNED",
            title: "Task baru ditugaskan",
            message: `Anda ditugaskan ke ${task.taskCode} - ${task.title}`,
            entity: "Task",
            entityId: task.id,
            actionUrl: "/internal/tasks",
            metadata: {
              taskCode: task.taskCode,
              projectId: task.projectId,
            },
          },
          tx,
        );
      }

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "CREATE",
          entity: "Task",
          entityId: task.id,
          details: {
            taskCode: task.taskCode,
            title: task.title,
            projectId: task.projectId,
            assigneeIds: requestedIds,
          },
        },
      });

      await captureAutomationCreated(tx, task.id, actorId);
      return template||publicationDate!==undefined?await tx.task.findUniqueOrThrow({where:{id:task.id},include:taskInclude}):task;
    },selectedTemplate||publicationDate!==undefined?{timeout:20000}:undefined);
  }

  async bulk(actorId: string, request: BulkTaskRequest) {
    // Fail the whole request before any write if the action permission is absent.
    await this.buildAccessWhere(actorId, "task.read");
    await this.buildAccessWhere(actorId, request.action === "delete" ? "task.delete" : "task.update");
    if (request.action === "assignee") {
      await this.buildAccessWhere(actorId, "task.assign");
    }

    return executeBulkTaskRequest(request, async (target) => {
      await this.getAccessibleTask(target.id, actorId, "task.read");
      if (request.action === "assignee") {
        await this.getAccessibleTask(target.id, actorId, "task.assign");
      }
      if (request.action === "delete") {
        await this.delete(target.id, actorId, target.updatedAt);
      } else {
        if (!request.patch) throw new ApiError("Bulk action tidak valid.", 400);
        await this.update(target.id, actorId, request.patch, target.updatedAt);
      }
    });
  }

  async update(id: string, actorId: string, dto: UpdateTaskDTO, expectedUpdatedAt?: Date, timelineOnly = false, allocationOnly = false) {
    if (allocationOnly && (timelineOnly || !expectedUpdatedAt || !dto.assigneeId || Object.keys(dto).some(key => key !== "assigneeId"))) {
      throw new ApiError("Input alokasi tidak valid.", 400);
    }
    if (allocationOnly) await this.prisma.$transaction(tx => requireGlobalAllocation(tx, actorId));
    const task = await this.getAccessibleTask(id, actorId, "task.update");
    if (expectedUpdatedAt && task.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new ApiError("Task telah berubah. Muat ulang dan pilih kembali.", 409);
    }
    if (dto.position !== undefined && dto.position !== task.position) {
      throw new ApiError(
        "Gunakan endpoint move untuk mengubah posisi task.",
        400,
      );
    }
    const changesBrief = dto.brief !== undefined || dto.referenceUrls !== undefined || dto.briefDocument !== undefined;
    let brief = dto.brief === undefined ? undefined : normalizeTaskBrief(dto.brief);
    let briefDocument: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined;
    let imageAttachmentIds: string[] = [];
    if (dto.briefDocument !== undefined) {
      if (dto.brief !== undefined) throw new ApiError("Kirim brief atau briefDocument, bukan keduanya.", 400);
      try {
        const normalized = normalizeBriefDocument(dto.briefDocument);
        brief = normalized.plain;
        imageAttachmentIds = briefImageIds(normalized.document);
        briefDocument = normalized.document === null ? Prisma.DbNull : normalized.document as unknown as Prisma.InputJsonValue;
      } catch (error) {
        throw new ApiError(error instanceof Error ? error.message : "Format brief tidak valid.", 400);
      }
    } else if (brief !== undefined && brief !== task.brief) {
      // Legacy clients still work; changed plain text must not leave a stale rich document.
      briefDocument = Prisma.DbNull;
    }
    const referenceUrls = dto.referenceUrls === undefined ? undefined : normalizeTaskReferences(dto.referenceUrls);
    if (changesBrief) {
      await this.getAccessibleTask(id, actorId, "task.read");
      assertTaskBriefVersion(dto.expectedUpdatedAt, task.updatedAt);
    }
    const normalizedTitle =
      dto.title !== undefined ? this.normalizeTaskTitle(dto.title) : undefined;
    if (
      dto.workflowInstanceId !== undefined &&
      dto.workflowInstanceId !== null
    ) {
      await this.validateWorkflowInstance(
        dto.workflowInstanceId,
        task.projectId,
      );
    }

    const beforeIds=assignmentIds(task.assignments);
    const requestedIds=this.requestedAssignees(dto,beforeIds);
    if(dto.assigneeIds!==undefined)assertTaskBriefVersion(dto.expectedUpdatedAt,task.updatedAt);
    const membershipChanged=requestedIds!==undefined&&!sameAssigneeSet(beforeIds,requestedIds);
    const addedIds=membershipChanged?addedAssigneeIds(beforeIds,requestedIds!):[];
    if(membershipChanged){
      await this.getAccessibleTask(id,actorId,"task.read");
      await this.getAccessibleTask(id,actorId,"task.assign");
      for(const userId of addedIds)await this.validateAssignee(userId);
    }

    if (dto.parentTaskId !== undefined && dto.parentTaskId !== null) {
      await this.validateParentTask(dto.parentTaskId, task.projectId, task.id);
    }

    this.validateDates(
      dto.startDate !== undefined ? dto.startDate : task.startDate,
      dto.dueDate !== undefined ? dto.dueDate : task.dueDate,
    );

    return this.prisma.$transaction(async (tx) => {
      await this.lockTaskProject(tx, task.projectId);

      await this.assertTaskUnchanged(tx, task);
      if(membershipChanged){
        for(const permission of ["task.read","task.update","task.assign"])if(!await canReadAssignedTask(tx,actorId,id,permission))throw new ApiError("Akses assignment telah berubah.",403);
      }
      if (allocationOnly) {
        await requireGlobalAllocation(tx, actorId);
        if (task.status === "COMPLETED") throw new ApiError("Task selesai tidak dapat dialokasikan.", 409);
        await assertAllocationTarget(tx, dto.assigneeId!);
        if (!membershipChanged) return task;
      }
      if (timelineOnly) {
        const read = await timelineReadScope(tx, actorId, "task.read");
        const write = await timelineReadScope(tx, actorId, "task.update");
        const allowed = await tx.task.findFirst({where:{AND:[read,write,{id,status:{not:"COMPLETED"}}]},select:{id:true}});
        if (!allowed) throw new ApiError("Task tidak ditemukan, selesai, atau tidak dapat dijadwalkan.", 403);
        if (task.startDate?.getTime() === dto.startDate?.getTime() && task.dueDate?.getTime() === dto.dueDate?.getTime()) return task;
      }
      const automationCapture = await beginAutomationCapture(tx, task);

      if (imageAttachmentIds.length) {
        const images = await tx.attachment.findMany({
          where: { taskId: id, id: { in: imageAttachmentIds } },
          select: { id: true, fileType: true, fileUrl: true },
        });
        try { assertBriefImageAttachments(imageAttachmentIds, images); }
        catch (error) { throw new ApiError(error instanceof Error ? error.message : "Gambar brief tidak valid.", 400); }
      }

      const statusChanged =
        dto.status !== undefined && dto.status !== task.status;
      if (statusChanged) await assertDependencyTransition(tx, id, task.status, dto.status!);

      const nextPosition = statusChanged
        ? await this.getNextTaskPosition(
            tx,
            task.projectId,
            dto.status!,
            task.id,
          )
        : task.position;

      let updated = await tx.task.update({
        where: {
          id,
        },
        data: {
          ...((timelineOnly || allocationOnly || membershipChanged) && { updatedAt: new Date(Math.max(Date.now(), task.updatedAt.getTime() + 1)) }),
          ...(normalizedTitle !== undefined && {
            title: normalizedTitle,
          }),
          ...(dto.description !== undefined && {
            description: dto.description.trim() || null,
          }),
          ...(brief !== undefined && { brief }),
          ...(briefDocument !== undefined && { briefDocument }),
          ...(referenceUrls !== undefined && { referenceUrls }),
          ...(dto.workflowInstanceId !== undefined && {
            workflowInstanceId: dto.workflowInstanceId,
          }),
          ...(dto.parentTaskId !== undefined && {
            parentTaskId: dto.parentTaskId,
          }),
          ...(dto.priority !== undefined && {
            priority: dto.priority,
          }),
          ...(dto.status !== undefined && {
            status: dto.status,
          }),
          ...(statusChanged && {
            position: nextPosition,
          }),
          ...(dto.startDate !== undefined && {
            startDate: dto.startDate,
          }),
          ...(dto.dueDate !== undefined && {
            dueDate: dto.dueDate,
          }),
        },
        include: taskInclude,
      });

      if(membershipChanged){
        // Project lock/version check above serializes every canonical change with proof/automation.
        await replaceTaskAssignments(tx,id,requestedIds!);
        await assertNewAssigneesReachable(tx,id,addedIds);
        updated=await tx.task.findUniqueOrThrow({where:{id},include:taskInclude});
      }
      if (changesBrief) await captureBriefEdit(tx, task, updated, actorId);

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "UPDATE",
          entity: "Task",
          entityId: id,
          details: {
            type: "TASK_UPDATE",
            ...(changesBrief && {
              briefChanged: task.brief !== updated.brief || JSON.stringify(task.briefDocument) !== JSON.stringify(updated.briefDocument),
              referencesChanged: JSON.stringify(task.referenceUrls) !== JSON.stringify(updated.referenceUrls),
              referenceCount: updated.referenceUrls.length,
            }),
            before: {
              title: task.title,
              description: task.description,
              workflowInstanceId: task.workflowInstanceId,
              assigneeIds: beforeIds,
              assigneeName: task.assignments.map(a=>a.user.name).join(", ")||null,
              parentTaskId: task.parentTaskId,
              parentTaskTitle: task.parentTask?.title ?? null,
              priority: task.priority,
              status: task.status,
              position: task.position,
              startDate: task.startDate?.toISOString() ?? null,
              dueDate: task.dueDate?.toISOString() ?? null,
            },
            after: {
              title: updated.title,
              description: updated.description,
              workflowInstanceId: updated.workflowInstanceId,
              assigneeIds: assignmentIds(updated.assignments),
              assigneeName: updated.assignments.map(a=>a.user.name).join(", ")||null,
              parentTaskId: updated.parentTaskId,
              parentTaskTitle: updated.parentTask?.title ?? null,
              priority: updated.priority,
              status: updated.status,
              position: updated.position,
              startDate: updated.startDate?.toISOString() ?? null,
              dueDate: updated.dueDate?.toISOString() ?? null,
            },
          },
        },
      });

      for(const recipientId of addedIds)if(recipientId!==actorId&&await canReadAssignedTask(tx,recipientId,id)){
        await this.notificationService.create(
          {
            recipientId,
            type: "TASK_ASSIGNED",
            title: "Task ditugaskan kepada Anda",
            message: `Anda ditugaskan ke ${updated.taskCode} - ${updated.title}`,
            entity: "Task",
            entityId: updated.id,
            actionUrl: "/internal/tasks",
            metadata: {
              taskCode: updated.taskCode,
              projectId: updated.projectId,
            },
          },
          tx,
        );
      }

      if(updated.status!==task.status)for(const recipientId of assignmentIds(updated.assignments))if(recipientId!==actorId&&await canReadAssignedTask(tx,recipientId,id)){
        await this.notificationService.create(
          {
            recipientId,
            type: "TASK_STATUS_CHANGED",
            title: "Status task berubah",
            message: `${updated.taskCode} berubah dari ${task.status} menjadi ${updated.status}`,
            entity: "Task",
            entityId: updated.id,
            actionUrl: "/internal/tasks",
            metadata: {
              taskCode: updated.taskCode,
              fromStatus: task.status,
              toStatus: updated.status,
            },
          },
          tx,
        );
      }

      await finishAutomationCapture(tx, id, actorId, automationCapture);
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  private async calculateMovePosition(
    tx: Prisma.TransactionClient,
    tasks: {
      id: string;
      position: number;
    }[],
    insertIndex: number,
  ): Promise<number> {
    const calculate = () => {
      const before = tasks[insertIndex - 1];
      const after = tasks[insertIndex];

      if (before && after) {
        return before.position + (after.position - before.position) / 2;
      }

      if (before) {
        return before.position + 1024;
      }

      if (after) {
        return after.position - 1024;
      }

      return 1024;
    };

    const isValid = (position: number) => {
      const before = tasks[insertIndex - 1];
      const after = tasks[insertIndex];

      return (
        Number.isFinite(position) &&
        (!before || position - before.position > 0.000001) &&
        (!after || after.position - position > 0.000001)
      );
    };

    let position = calculate();

    if (isValid(position)) {
      return position;
    }

    // Rebalance ketika jarak antar-position
    // terlalu kecil atau terdapat posisi identik.
    for (let index = 0; index < tasks.length; index++) {
      const nextPosition = (index + 1) * 1024;

      if (tasks[index].position !== nextPosition) {
        await tx.task.update({
          where: {
            id: tasks[index].id,
          },

          data: {
            position: nextPosition,
          },
        });

        tasks[index].position = nextPosition;
      }
    }

    position = calculate();

    if (!isValid(position)) {
      throw new ApiError("Gagal menghitung posisi task.", 409);
    }

    return position;
  }

  async move(id: string, actorId: string, dto: MoveTaskDTO) {
    const currentTask = await this.getAccessibleTask(
      id,
      actorId,
      "task.manage",
    );

    const readWhere = await this.buildAccessWhere(actorId, "task.read");

    const manageWhere = await this.buildAccessWhere(actorId, "task.manage");

    if (dto.beforeTaskId === id || dto.afterTaskId === id) {
      throw new ApiError(
        "Task tidak dapat menjadi referensi dirinya sendiri",
        400,
      );
    }

    if (dto.beforeTaskId && dto.beforeTaskId === dto.afterTaskId) {
      throw new ApiError("Referensi posisi task tidak valid", 400);
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockTaskProject(tx, currentTask.projectId);

      await this.assertTaskUnchanged(tx, currentTask);

      const source = await tx.task.findFirst({
        where: {
          AND: [readWhere, manageWhere, { id }],
        },
        include: taskInclude,
      });

      if (!source) {
        throw new ApiError(
          "Task tidak ditemukan atau tidak dapat diakses",
          404,
        );
      }

      const references = [dto.beforeTaskId, dto.afterTaskId].filter(
        (value): value is string => Boolean(value),
      );

      if (references.length > 0) {
        const validReferences = await tx.task.findMany({
          where: {
            AND: [
              readWhere,
              {
                id: {
                  in: references,
                },
                projectId: source.projectId,
                status: dto.status,
              },
            ],
          },

          select: {
            id: true,
          },
        });

        if (validReferences.length !== references.length) {
          throw new ApiError(
            "Referensi task tidak valid atau tidak dapat diakses",
            400,
          );
        }
      }

      await assertDependencyTransition(tx, id, source.status, dto.status);

      // Ambil seluruh posisi aktual di database.
      // Bukan hanya task pada halaman frontend.
      const targetTasks = await tx.task.findMany({
        where: {
          projectId: source.projectId,
          status: dto.status,
          id: {
            not: id,
          },
        },

        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],

        select: {
          id: true,
          position: true,
        },
      });

      let insertIndex = targetTasks.length;

      const beforeIndex = dto.beforeTaskId
        ? targetTasks.findIndex((task) => task.id === dto.beforeTaskId)
        : -1;

      const afterIndex = dto.afterTaskId
        ? targetTasks.findIndex((task) => task.id === dto.afterTaskId)
        : -1;

      if (
        (dto.beforeTaskId && beforeIndex === -1) ||
        (dto.afterTaskId && afterIndex === -1)
      ) {
        throw new ApiError(
          "Posisi referensi telah berubah. Muat ulang Board.",
          409,
        );
      }

      if (dto.beforeTaskId && dto.afterTaskId) {
        if (beforeIndex + 1 !== afterIndex) {
          throw new ApiError(
            "Urutan task telah berubah. Muat ulang Board.",
            409,
          );
        }

        insertIndex = afterIndex;
      } else if (dto.beforeTaskId) {
        insertIndex = beforeIndex + 1;
      } else if (dto.afterTaskId) {
        insertIndex = afterIndex;
      }

      const automationCapture = await beginAutomationCapture(tx, source);
      const position = await this.calculateMovePosition(
        tx,
        targetTasks,
        insertIndex,
      );

      const task = await tx.task.update({
        where: {
          id,
        },

        data: {
          status: dto.status,
          position,
        },

        include: taskInclude,
      });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "MOVE",
          entity: "Task",
          entityId: task.id,

          details: {
            fromStatus: source.status,
            toStatus: task.status,
            beforeTaskId: dto.beforeTaskId ?? null,
            afterTaskId: dto.afterTaskId ?? null,
            position,
          },
        },
      });

      if(task.status!==source.status)for(const recipientId of assignmentIds(task.assignments))if(recipientId!==actorId&&await canReadAssignedTask(tx,recipientId,task.id)){
        await this.notificationService.create(
          {
            recipientId,
            type: "TASK_STATUS_CHANGED",
            title: "Status task berubah",
            message: `${task.taskCode} berubah dari ${source.status} menjadi ${task.status}`,
            entity: "Task",
            entityId: task.id,
            actionUrl: "/internal/tasks",

            metadata: {
              taskCode: task.taskCode,
              fromStatus: source.status,
              toStatus: task.status,
            },
          },
          tx,
        );
      }

      await finishAutomationCapture(tx, task.id, actorId, automationCapture);
      return task;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async getActivity(id: string, actorId: string, page = 1, limit = 20) {
    await this.getAccessibleTask(id, actorId, "task.read");

    const skip = (page - 1) * limit;

    const where: Prisma.AuditLogWhereInput = {
      entity: "Task",
      entityId: id,
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          createdAt: "desc",
        },
        select: {
          id: true,
          action: true,
          entity: true,
          entityId: true,
          details: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),

      this.prisma.auditLog.count({
        where,
      }),
    ]);

    return {
      data: data.map(entry => ({ ...entry, details: publicTaskAuditDetails(entry.details) })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async delete(id: string, actorId: string, expectedUpdatedAt?: Date) {
    const task = await this.getAccessibleTask(id, actorId, "task.delete");
    if (expectedUpdatedAt && task.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new ApiError("Task telah berubah. Muat ulang dan pilih kembali.", 409);
    }

    if (task._count.subtasks > 0) {
      throw new ApiError(
        "Task yang masih memiliki subtask tidak dapat dihapus",
        400,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockTaskProject(tx, task.projectId);
      await this.assertTaskUnchanged(tx, task);

      const subtaskCount = await tx.task.count({
        where: {
          parentTaskId: id,
        },
      });

      if (subtaskCount > 0) {
        throw new ApiError(
          "Task yang masih memiliki subtask tidak dapat dihapus",
          400,
        );
      }
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "DELETE",
          entity: "Task",
          entityId: task.id,
          details: {
            taskCode: task.taskCode,
            title: task.title,
          },
        },
      });

      await tx.task.delete({
        where: { id },
      });

      return {
        message: "Task berhasil dihapus",
      };
    });
  }
}
