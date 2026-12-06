import cron from "node-cron";
import { container } from "tsyringe";
import { getEmailConfig } from "../modules/email/email-config";
import { getDeadlineConfig } from "../modules/email/project-deadline.config";
import { ProjectDeadlineService } from "../modules/email/project-deadline.service";

let initialized = false;
export function initializeProjectDeadlineCron(): void {
  if (initialized) return;
  try {
    const config = getDeadlineConfig();
    if (!config.enabled || !getEmailConfig().enabled) return;
    if (!cron.validate(config.cron))
      throw new Error("Invalid deadline cron expression");
    cron.schedule(
      config.cron,
      async () => {
        try {
          const result = await container
            .resolve(ProjectDeadlineService)
            .run({ dryRun: false });
          console.log("[CRON][PROJECT_DEADLINE]", JSON.stringify(result));
        } catch {
          console.error("[CRON][PROJECT_DEADLINE] scan failed");
        }
      },
      { timezone: config.timezone, noOverlap: true },
    );
    initialized = true;
    console.log(
      "[CRON][PROJECT_DEADLINE] scheduled",
      config.cron,
      config.timezone,
    );
  } catch {
    console.error(
      "[CRON][PROJECT_DEADLINE] invalid configuration; scheduler disabled",
    );
  }
}
