import { PUBLICATION_SYSTEM_KEY } from "./calendar-contract";

// A cleared DATE value is deleted by writeCustomValues. Corrupt existing values
// are deliberately excluded from the queue, rather than silently overwritten.
export function calendarUnscheduledConstraint(fields: readonly {id:string;systemKey:string|null;type:string;archivedAt:unknown}[]) {
  const field=fields.find(f=>f.systemKey===PUBLICATION_SYSTEM_KEY&&f.type==="DATE"&&f.archivedAt===null);
  return field ? {customFieldValues:{none:{fieldId:field.id}}} : null;
}
export function validateCalendarQueueQuery(month: unknown, unscheduled: unknown) {
  if(unscheduled===undefined)return false;
  if(unscheduled!=="true")throw Error("Filter unscheduled tidak valid.");
  if(month!==undefined)throw Error("calendarMonth dan calendarUnscheduled tidak dapat digabungkan.");
  return true;
}
