import cookieParser from "cookie-parser";
import cors from "cors";
import "dotenv/config";
import express, { json } from "express";
import helmet from "helmet";
import "reflect-metadata";
import { container } from "tsyringe";
import { env } from "./config";

import { initializeNotificationCron } from "./cron/notification.cron";
import { initializeRecurringBillingCron } from "./cron/recurring-billing.cron";
import { initializeRecurringTasksCron } from "./cron/recurring-tasks.cron";
import { initializeTaskAutomationCron } from "./cron/task-automation.cron";
import { errorMiddleware } from "./middleware/error.middleware";
import { globalLimiter } from "./middleware/rateLimiter.middleware";
import { knowledgeRouter } from "./modules/knowledge/knowledge.route";
import { ActivityRouter } from "./modules/activity/activity.router";
import { AuthRouter } from "./modules/auth/auth.router";
import { ClientPortalRouter } from "./modules/client-portal/client-portal.router";
import { ClientRouter } from "./modules/client/client.route";
import { ContactPersonRouter } from "./modules/contact-person/contact-person.route";
import { ContractRenewalWorkflowRouter } from "./modules/contract/contract-renewal-workflow.route";
import { ContractRenewalRouter } from "./modules/contract/contract-renewal.route";
import { ContractRouter } from "./modules/contract/contract.route";
import { DeliverableRouter } from "./modules/deliverable/deliverable.router";
import { FinanceDashboardRouter } from "./modules/finance/finance-dashboard.route";
import { InvoiceRouter } from "./modules/invoice/invoice.router";
import { LeadRouter } from "./modules/lead/lead.router";
import { MasterServiceRouter } from "./modules/master-service/master-service.router";
import { NotificationRouter } from "./modules/notification/notification.router";
import { EmailManagementRouter } from "./modules/email/email-management.router";
import { PaymentRouter } from "./modules/payment/payment.route";
import { registerPerformanceProviders } from "./modules/performance/providers/register-performance-providers";
import { PerformanceConnectionRouter } from "./modules/performance/route/performance-connection.route";
import { PerformanceDataRouter } from "./modules/performance/route/performance-data.route";
import { PerformanceGoogleAccountRouter } from "./modules/performance/route/performance-google-account.route";
import { PerformanceGoogleOAuthRouter } from "./modules/performance/route/performance-google-oauth.route";
import { PerformanceMappingRouter } from "./modules/performance/route/performance-mapping.route";
import { PerformanceMetaAccountRouter } from "./modules/performance/route/performance-meta-account.route";
import { PerformanceMetaOAuthRouter } from "./modules/performance/route/performance-meta-oauth.route";
import { PerformanceSyncRouter } from "./modules/performance/route/performance-sync.route";
import { PerformanceTikTokAccountRouter } from "./modules/performance/route/performance-tiktok-account.route";
import { PerformanceTikTokOAuthRouter } from "./modules/performance/route/performance-tiktok-oauth.route";
import { ProfitabilityRouter } from "./modules/profitability/profitability.route";
import { ProjectServiceRouter } from "./modules/project-service/project-service.route";
import { ProjectRouter } from "./modules/project/project.router";
import { ProposalRouter } from "./modules/proposal/proposal.router";
import { QuotationRouter } from "./modules/quotation/quotation.router";
import { RbacRouter } from "./modules/rbac/rbac.router";
import { RecurringBillingRouter } from "./modules/recurring-billing/recurring-billing.route";
import { ClientKpiRouter } from "./modules/reporting/router/client-kpi.route";
import { ProjectReportRouter } from "./modules/reporting/router/project-report.route";
import { TeamWorkloadRouter } from "./modules/reporting/router/team-workload.route";
import { ServiceCategoryRouter } from "./modules/service-category/service-category.router";
import { SupportTicketRouter } from "./modules/support-ticket/support-ticket.router";
import { TaskAttachmentRoute } from "./modules/task/route/task-attachment.route";
import { TaskChecklistRoute } from "./modules/task/route/task-checklist.route";
import { TaskCommentRoute } from "./modules/task/route/task-comment.route";
import { TaskRoute } from "./modules/task/route/task.route";
import { TeamRouter } from "./modules/team/team.router";
import { WorkflowTemplateRouter } from "./modules/workflow-template/workflow-template.route";

export default class App {
  public app;

  constructor() {
    registerPerformanceProviders();
    this.app = express();
    this.configure();
    this.routes();
    this.handleError();
  }

  private configure(): void {
    this.app.set("trust proxy", 1);

    this.app.use(helmet());

    // Docker HTTP liveness: no database calls, auth, or rate limiting.
    this.app.get("/healthz", (_, res) => {
      res.set("Cache-Control", "no-store");
      res.status(200).json({ status: "ok" });
    });

    this.app.use(
      cors({
        origin: env()
          .CORS_ORIGIN.split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: [
          "Content-Type",
          "Authorization",
          "X-Requested-With",
          "x-country",
        ],
      }),
    );

    this.app.use(globalLimiter);
    this.app.use(cookieParser());
    this.app.use(json({ limit: "50mb" }));
  }
  private routes(): void {
    const rbacRouter = container.resolve(RbacRouter);
    const authRouter = container.resolve(AuthRouter);
    const leadRouter = container.resolve(LeadRouter);
    const activityRouter = container.resolve(ActivityRouter);
    const proposalRouter = container.resolve(ProposalRouter);
    const quotationRouter = container.resolve(QuotationRouter);
    const clientRouter = container.resolve(ClientRouter);
    const contactPersonRouter = container.resolve(ContactPersonRouter);
    const contractRouter = container.resolve(ContractRouter);
    const masterServiceRouter = container.resolve(MasterServiceRouter);
    const workflowTemplateRouter = container.resolve(WorkflowTemplateRouter);
    const projectRouter = container.resolve(ProjectRouter);
    const projectServiceRouter = container.resolve(ProjectServiceRouter);
    const taskRoute = container.resolve(TaskRoute);
    const taskChecklistRoute = container.resolve(TaskChecklistRoute);
    const taskCommentRoute = container.resolve(TaskCommentRoute);
    const taskAttachmentRoute = container.resolve(TaskAttachmentRoute);
    const notificationRouter = container.resolve(NotificationRouter);
    const teamRouter = container.resolve(TeamRouter);
    const clientPortalRouter = container.resolve(ClientPortalRouter);
    const invoiceRouter = container.resolve(InvoiceRouter);
    const paymentRouter = container.resolve(PaymentRouter);
    const financeDashboardRouter = container.resolve(FinanceDashboardRouter);
    const recurringBillingRouter = container.resolve(RecurringBillingRouter);
    const profitabilityRouter = container.resolve(ProfitabilityRouter);
    const projectReportRouter = container.resolve(ProjectReportRouter);
    const teamWorkloadRouter = container.resolve(TeamWorkloadRouter);
    const clientKpiRouter = container.resolve(ClientKpiRouter);
    const contractRenewalRouter = container.resolve(ContractRenewalRouter);
    const deliverableRouter = container.resolve(DeliverableRouter);
    const contractRenewalWorkflowRouter = container.resolve(
      ContractRenewalWorkflowRouter,
    );

    const performanceConnectionRouter = container.resolve(
      PerformanceConnectionRouter,
    );
    const performanceMappingRouter = container.resolve(
      PerformanceMappingRouter,
    );
    const performanceSyncRouter = container.resolve(PerformanceSyncRouter);
    const performanceGoogleOAuthRouter = container.resolve(
      PerformanceGoogleOAuthRouter,
    );

    const performanceGoogleAccountRouter = container.resolve(
      PerformanceGoogleAccountRouter,
    );
    const performanceDataRouter = container.resolve(PerformanceDataRouter);
    const performanceMetaOAuthRouter = container.resolve(
      PerformanceMetaOAuthRouter,
    );

    const performanceMetaAccountRouter = container.resolve(
      PerformanceMetaAccountRouter,
    );
    const performanceTikTokOAuthRouter = container.resolve(
      PerformanceTikTokOAuthRouter,
    );
    const performanceTikTokAccountRouter = container.resolve(
      PerformanceTikTokAccountRouter,
    );
    const supportTicketRouter = container.resolve(SupportTicketRouter);
    const serviceCategoryRouter = container.resolve(ServiceCategoryRouter);

    this.app.get("/", (_, res) => {
      res.send("Welcome");
    });
    this.app.use("/knowledge", knowledgeRouter());
    this.app.use("/rbac", rbacRouter.getRouter());
    this.app.use("/auth", authRouter.getRouter());
    this.app.use("/leads", leadRouter.getRouter());
    this.app.use("/activities", activityRouter.getRouter());
    this.app.use("/proposals", proposalRouter.getRouter());
    this.app.use("/quotations", quotationRouter.getRouter());
    this.app.use("/clients", clientRouter.getRouter());
    this.app.use("/contact-persons", contactPersonRouter.getRouter());
    this.app.use("/contracts", contractRouter.getRouter());
    this.app.use("/contracts", contractRenewalRouter.getRouter());
    this.app.use("/contracts", contractRenewalWorkflowRouter.getRouter());
    this.app.use("/master-services", masterServiceRouter.getRouter());
    this.app.use("/workflow-templates", workflowTemplateRouter.getRouter());
    this.app.use("/projects", projectRouter.getRouter());
    this.app.use("/project-services", projectServiceRouter.getRouter());
    this.app.use("/tasks", taskRoute.router);
    this.app.use("/", taskChecklistRoute.router);
    this.app.use("/", taskCommentRoute.router);
    this.app.use("/", taskAttachmentRoute.router);
    this.app.use("/notifications", notificationRouter.getRouter());
    this.app.use("/email-deliveries", container.resolve(EmailManagementRouter).getRouter());
    this.app.use("/teams", teamRouter.router);
    this.app.use("/client", clientPortalRouter.getRouter());
    this.app.use("/invoices", invoiceRouter.getRouter());
    this.app.use("/payments", paymentRouter.getRouter());
    this.app.use("/finance", financeDashboardRouter.getRouter());
    this.app.use("/recurring-billings", recurringBillingRouter.getRouter());
    this.app.use("/profitability", profitabilityRouter.getRouter());
    this.app.use("/reports", projectReportRouter.getRouter());
    this.app.use("/reports", teamWorkloadRouter.getRouter());
    this.app.use("/reports", clientKpiRouter.getRouter());
    this.app.use("/performance", performanceConnectionRouter.getRouter());
    this.app.use("/performance", performanceMappingRouter.getRouter());
    this.app.use("/performance", performanceSyncRouter.getRouter());
    this.app.use("/performance", performanceGoogleOAuthRouter.getRouter());
    this.app.use("/performance", performanceGoogleAccountRouter.getRouter());
    this.app.use("/performance", performanceDataRouter.getRouter());
    this.app.use("/performance", performanceMetaOAuthRouter.getRouter());
    this.app.use("/performance", performanceMetaAccountRouter.getRouter());
    this.app.use("/performance", performanceTikTokOAuthRouter.getRouter());
    this.app.use("/performance", performanceTikTokAccountRouter.getRouter());
    this.app.use("/deliverables", deliverableRouter.getRouter());
    this.app.use("/support-tickets", supportTicketRouter.getRouter());
    this.app.use("/service-categories", serviceCategoryRouter.getRouter());
  }

  private handleError(): void {
    this.app.use(errorMiddleware);
  }

  public async start(): Promise<void> {
    try {
      //   const prismaService = container.resolve(PrismaService);
      // matikan kalau sudah di deploy
      // await syncPermissionsToDatabase(prismaService);
      //   console.log("✅ Sinkronisasi permissions berhasil dijalankan!");
    } catch (error) {
      console.error("❌ Gagal menjalankan sinkronisasi permissions:", error);
    }

    // Melanjutkan menyalakan server Express
    this.app.listen(env().PORT, () => {
      console.log(`  ➜  [API] Local:   http://localhost:${env().PORT}`);
      try {
        initializeNotificationCron();
        initializeRecurringBillingCron();
        initializeRecurringTasksCron();
        initializeTaskAutomationCron();
        console.log("✅ Notification cron berhasil diinisialisasi");
      } catch (error) {
        console.error("❌ Gagal menginisialisasi Cron Jobs:", error);
      }
    });
  }
}
