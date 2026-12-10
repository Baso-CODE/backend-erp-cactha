export const MAX_HISTORY_LIMIT = 50;
export const MAX_VERSION = 2147483647;
export const DEFAULT_HISTORY_LIMIT = 20;
export function historyTaskId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw Error("ID task tidak valid.");
  return value.toLowerCase();
}
function positive(value: unknown, max: number): number {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > max) throw Error("Parameter versi atau pagination tidak valid.");
  return Number(value);
}
export function historyVersion(value: unknown): number { return positive(value, MAX_VERSION); }
export function historyQuery(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Query history tidak valid.");
  const q = raw as Record<string, unknown>;
  if (Object.keys(q).some(k => k !== "limit" && k !== "before")) throw Error("Parameter history tidak didukung.");
  return { limit: q.limit === undefined ? DEFAULT_HISTORY_LIMIT : positive(q.limit, MAX_HISTORY_LIMIT), before: q.before === undefined ? undefined : historyVersion(q.before) };
}
export function historyPage<T extends { version: number }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  return { rows: items, nextBefore: hasMore ? items[items.length - 1]!.version : null };
}
