export function recoveryEnabled(env:NodeJS.ProcessEnv=process.env){
  const flag=env.PROJECT_DEADLINE_RECOVERY_ENABLED??"false";
  if(flag!=="true"&&flag!=="false")throw new Error("Invalid recovery flag");
  return flag==="true";
}
export const RECOVERY_CRON="15 9-23 * * *";
