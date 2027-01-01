import { Router } from "express";
import { registerRecurringScheduleRoutes } from "./recurring-schedule-routes";
import { registerTaskDependencyRoutes } from "./task-dependency-routes";
import { registerTaskBriefHistoryRoutes } from "./task-brief-history-routes";
import { registerTaskAutomationRoutes } from "./task-automation-routes";
import { registerTaskTimelineRoutes } from "./task-timeline-routes";
import { registerTaskWorkloadRoutes } from "./task-workload-routes";
import { registerTaskProofRoutes } from "./task-proof-routes";
import { registerTaskTimeEntryRoutes } from "./task-time-entry-routes";
import { inject, injectable } from "tsyringe";

import { authenticateToken } from "../../../middleware/auth.middleware";
import { requirePermissions } from "../../../middleware/permission.middleware";
import { validateBody } from "../../../middleware/validateBody.middleware";
import { validateQuery } from "../../../middleware/validateQuery.middleware";
import { TaskController } from "../controller/task.controller";
import { CreateTaskDTO } from "../dto/create-task.dto";
import { MoveTaskDTO } from "../dto/move-task.dto";
import { QueryTaskActivityDTO } from "../dto/query-task-activity.dto";
import { QueryTaskDTO } from "../dto/query-task.dto";
import { UpdateTaskDTO } from "../dto/update-task.dto";

@injectable()
export class TaskRoute {
  public readonly router = Router();

  constructor(
    @inject(TaskController)
    private readonly taskController: TaskController,
  ) {
    this.initializeRoutes();
  }

  private initializeRoutes() {
    this.router.use(authenticateToken);
    registerRecurringScheduleRoutes(this.router);
    registerTaskDependencyRoutes(this.router);
    registerTaskBriefHistoryRoutes(this.router);
    registerTaskAutomationRoutes(this.router);
    registerTaskTimelineRoutes(this.router);
    registerTaskWorkloadRoutes(this.router);
    registerTaskProofRoutes(this.router);
    registerTaskTimeEntryRoutes(this.router);
    this.router.get("/task-templates",requirePermissions("task.read"),this.taskController.getTaskTemplates);
    this.router.get("/task-templates/:templateId",requirePermissions("task.read"),this.taskController.getTaskTemplate);
    this.router.post("/task-templates",requirePermissions("task.read","task.manage"),this.taskController.createTaskTemplate);
    this.router.patch("/task-templates/:templateId",requirePermissions("task.read","task.manage"),this.taskController.updateTaskTemplate);

    this.router.get("/saved-views",requirePermissions("task.read"),this.taskController.getSavedViews);
    this.router.post("/saved-views",requirePermissions("task.read"),this.taskController.createSavedView);
    this.router.patch("/saved-views/:viewId",requirePermissions("task.read"),this.taskController.updateSavedView);
    this.router.delete("/saved-views/:viewId",requirePermissions("task.read"),this.taskController.deleteSavedView);

    this.router.get("/custom-fields", requirePermissions("task.read"), this.taskController.getCustomFieldCatalog);
    this.router.post("/custom-fields", requirePermissions("task.read", "task.manage"), this.taskController.createCustomField);
    this.router.patch("/custom-fields/:fieldId", requirePermissions("task.read", "task.manage"), this.taskController.updateCustomField);
    this.router.post("/:id/duplicate",requirePermissions("task.read","task.create","task.update"),this.taskController.duplicate);
    this.router.get("/:id/custom-fields", requirePermissions("task.read"), this.taskController.getTaskCustomFields);
    this.router.get("/:id/custom-fields/people", requirePermissions("task.read", "task.update"), this.taskController.getCustomFieldPeople);
    this.router.patch("/:id/custom-fields", requirePermissions("task.read", "task.update"), this.taskController.saveTaskCustomFields);



    this.router.get(
      "/overview",
      requirePermissions("task.read"),
      this.taskController.getOverview,
    );

    this.router.get(
      "/",
      requirePermissions("task.read"),
      validateQuery(QueryTaskDTO),
      this.taskController.getAll,
    );

    this.router.get(
      "/:id/activity",
      requirePermissions("task.read"),
      validateQuery(QueryTaskActivityDTO),
      this.taskController.getActivity,
    );
    this.router.get(
      "/client-options",
      requirePermissions("task.read", "client.read"),
      this.taskController.getClientOptions,
    );

    this.router.patch(
      "/:id/notification-read",
      requirePermissions("task.read"),
      this.taskController.markNotificationSnapshotRead,
    );

    this.router.get(
      "/:id",
      requirePermissions("task.read"),
      this.taskController.getById,
    );

    this.router.post(
      "/bulk",
      requirePermissions("task.read"),
      this.taskController.bulk,
    );

    this.router.post(
      "/",
      requirePermissions("task.create"),
      validateBody(CreateTaskDTO),
      this.taskController.create,
    );

    this.router.patch(
      "/:id",
      requirePermissions("task.update"),
      validateBody(UpdateTaskDTO),
      this.taskController.update,
    );

    this.router.patch(
      "/:id/move",
      requirePermissions("task.manage"),
      validateBody(MoveTaskDTO),
      this.taskController.move,
    );

    this.router.delete(
      "/:id",
      requirePermissions("task.delete"),
      this.taskController.delete,
    );
  }
}
