export type BriefSnapshot = { brief: string | null; briefDocument: unknown };
// PostgreSQL JSONB can reorder object keys. Preserve array order, text and all formatting.
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const object = value as Record<string, unknown>;
  return "{" + Object.keys(object).sort().map(key => JSON.stringify(key) + ":" + canonical(object[key])).join(",") + "}";
}
export function briefChanged(before: BriefSnapshot, after: BriefSnapshot): boolean {
  return before.brief !== after.brief || canonical(before.briefDocument) !== canonical(after.briefDocument);
}
