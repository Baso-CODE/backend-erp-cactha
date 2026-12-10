export type Snapshot = { brief: string | null; briefDocument: unknown };
const MAX_JSON = 1_000_000;
export function stableJson(value: unknown): string {
  // JSON payloads are bounded; preserve array order and ignore object key order.
  const raw = JSON.stringify(value);
  if (raw === undefined || raw.length > MAX_JSON) throw Error("Snapshot melampaui batas perbandingan.");
  let nodes = 0;
  function ordered(v: unknown, depth: number): unknown {
    if (++nodes > 100_000 || depth > 32) throw Error("Snapshot melampaui batas struktur.");
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(x => ordered(x, depth + 1));
    const obj = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(obj).sort().map(k => [k, ordered(obj[k], depth + 1)]));
  }
  return JSON.stringify(ordered(value, 0));
}
export function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return a.brief === b.brief && stableJson(a.briefDocument) === stableJson(b.briefDocument);
}
export type DiffLine = { kind: "same" | "added" | "removed"; text: string };
const MAX_LINES = 250;
const MAX_TEXT = 20000;
export function compareSnapshots(a: Snapshot, b: Snapshot) {
  const identical = sameSnapshot(a, b);
  const textChanged = a.brief !== b.brief;
  const documentChanged = stableJson(a.briefDocument) !== stableJson(b.briefDocument);
  const from = a.brief ?? "", to = b.brief ?? "";
  const x = from === "" ? [] : from.split(/\r\n|\r|\n/), y = to === "" ? [] : to.split(/\r\n|\r|\n/);
  if (from.length > MAX_TEXT || to.length > MAX_TEXT || x.length > MAX_LINES || y.length > MAX_LINES) return { identical, textChanged, documentChanged, lines: null };
  const dp = Array.from({length: x.length + 1}, () => new Uint16Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? 1 + dp[i+1]![j+1]! : Math.max(dp[i+1]![j]!, dp[i]![j+1]!);
  const lines: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { lines.push({kind:"same", text:x[i++]!}); j++; }
    else if (i < x.length && (j === y.length || dp[i+1]![j]! >= dp[i]![j+1]!)) lines.push({kind:"removed",text:x[i++]!});
    else lines.push({kind:"added",text:y[j++]!});
  }
  return { identical, textChanged, documentChanged, lines };
}
