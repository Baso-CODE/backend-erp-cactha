const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getDashboardDateRange(now = new Date()) {
  const jakartaNow = new Date(now.getTime() + JAKARTA_OFFSET_MS);

  const todayStart = new Date(
    Date.UTC(
      jakartaNow.getUTCFullYear(),
      jakartaNow.getUTCMonth(),
      jakartaNow.getUTCDate(),
    ) - JAKARTA_OFFSET_MS,
  );

  const upcomingEnd = new Date(todayStart.getTime() + 7 * DAY_MS);

  return {
    todayStart,
    upcomingEnd,
    timezone: "Asia/Jakarta" as const,
  };
}
