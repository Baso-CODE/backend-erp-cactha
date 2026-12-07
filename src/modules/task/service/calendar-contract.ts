// Date-only values are intentionally not converted to browser-local midnight.
export const PUBLICATION_SYSTEM_KEY = "PUBLICATION_DATE";
export const MIN_CALENDAR_YEAR = 1900;
export const MAX_CALENDAR_YEAR = 2199;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
export function validCalendarMonth(raw: unknown): raw is string {
  return typeof raw === "string" && monthPattern.test(raw) &&
    Number(raw.slice(0,4)) >= MIN_CALENDAR_YEAR && Number(raw.slice(0,4)) <= MAX_CALENDAR_YEAR;
}
export function calendarMonthBounds(raw: unknown) {
  if (!validCalendarMonth(raw)) throw Error("Bulan kalender tidak valid (YYYY-MM, 1900–2199).");
  const year = Number(raw.slice(0,4)), month = Number(raw.slice(5));
  const next = month === 12 ? `${year+1}-01` : `${year}-${String(month+1).padStart(2,"0")}`;
  return { start: `${raw}-01`, end: `${next}-01` };
}
export function shiftCalendarMonth(raw: string, step: -1 | 1): string | null {
  if (!validCalendarMonth(raw)) throw Error("Bulan kalender tidak valid.");
  const year = Number(raw.slice(0,4)), month = Number(raw.slice(5));
  const next = new Date(Date.UTC(year, month-1+step, 1)).toISOString().slice(0,7);
  return validCalendarMonth(next) ? next : null;
}
export function jakartaDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit" }).formatToParts(now);
  const part = (type: "year"|"month"|"day") => parts.find(p=>p.type===type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function calendarMonthFromUrl(raw: unknown, now = new Date()): string {
  return validCalendarMonth(raw) ? raw : jakartaDate(now).slice(0,7);
}
export function calendarCells(month: string): (string|null)[] {
  const bounds = calendarMonthBounds(month);
  const first = new Date(`${bounds.start}T00:00:00Z`);
  const days = Math.round((Date.parse(bounds.end)-Date.parse(bounds.start))/86400000);
  const offset = (first.getUTCDay()+6)%7; // Monday first
  const result: (string|null)[] = Array.from({length:offset},()=>null);
  for(let i=1;i<=days;i++) result.push(`${month}-${String(i).padStart(2,"0")}`);
  while(result.length%7) result.push(null);
  return result;
}
export function isDateInCalendarMonth(value: unknown, month: string): value is string {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const bounds=calendarMonthBounds(month);
  if(value<bounds.start||value>=bounds.end) return false;
  const parsed=new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}

// Keep the month condition independent of authorization and user filters;
// the service combines this with its existing access predicate using AND.
export function calendarRangeConstraint(month: unknown, fields: readonly {id:string;systemKey:string|null;type:string;archivedAt:unknown}[]) {
  const bounds=calendarMonthBounds(month);
  const field=fields.find(f=>f.systemKey===PUBLICATION_SYSTEM_KEY&&f.type==="DATE"&&f.archivedAt===null);
  if(!field)return null;
  return {customFieldValues:{some:{fieldId:field.id,dateValue:{gte:bounds.start,lt:bounds.end}}}};
}
