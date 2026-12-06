import cron from "node-cron";
import { container } from "tsyringe";
import { getEmailConfig } from "../modules/email/email-config";
import { getDeadlineConfig } from "../modules/email/project-deadline.config";
import { ProjectDeadlineService } from "../modules/email/project-deadline.service";

import { recoveryEnabled, RECOVERY_CRON } from "../modules/email/email-recovery";

let initialized = false;
let busy = false;
export function initializeProjectDeadlineCron(): void {
  if (initialized) return;
  try {
    const config = getDeadlineConfig();
    if (!config.enabled || !getEmailConfig().enabled) return;
    if (!cron.validate(config.cron))
      throw new Error("Invalid deadline cron expression");
    const recover = recoveryEnabled();
    const scan = async () => {
      if (busy) return;
      busy = true;
        try {
          const result = await container
            .resolve(ProjectDeadlineService)
            .run({ dryRun: false });
          console.log("[CRON][PROJECT_DEADLINE]", JSON.stringify(result));
        } catch { console.error("[CRON][PROJECT_DEADLINE] scan failed"); }
      finally { busy = false; }
    };
    cron.schedule(config.cron, scan, { timezone: config.timezone, noOverlap: true });
    if (recover) {
      cron.schedule(RECOVERY_CRON, scan, { timezone: config.timezone, noOverlap: true });
      console.log("[CRON][PROJECT_DEADLINE] same-day recovery scheduled", RECOVERY_CRON);
    }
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
