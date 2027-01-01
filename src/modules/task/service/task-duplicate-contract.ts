import type { BriefNode } from "./brief-document";

export type TaskDuplicateRequest = { title: string; expectedUpdatedAt: string; requestId: string; omitBriefImages: boolean };

export function parseTaskDuplicateRequest(raw: unknown): TaskDuplicateRequest {
  if(!raw || typeof raw!=="object" || Array.isArray(raw))throw Error("Request duplicate tidak valid.");
  const r=raw as Record<string,unknown>;
  if(Object.keys(r).some(k=>!["title","expectedUpdatedAt","requestId","omitBriefImages"].includes(k)))throw Error("Field duplicate tidak valid.");
  const title=typeof r.title==="string"?r.title.trim():"";
  if(title.length<2||title.length>200)throw Error("Judul harus 2–200 karakter.");
  if(typeof r.expectedUpdatedAt!=="string"||!Number.isFinite(Date.parse(r.expectedUpdatedAt)))throw Error("Versi task tidak valid.");
  if(typeof r.requestId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(r.requestId))throw Error("Request ID tidak valid.");
  if(typeof r.omitBriefImages!=="boolean")throw Error("Konfirmasi gambar wajib diisi.");
  return {title,expectedUpdatedAt:new Date(r.expectedUpdatedAt).toISOString(),requestId:r.requestId.toLowerCase(),omitBriefImages:r.omitBriefImages};
}
export function duplicateBriefNode(node: BriefNode, omitImages: boolean): BriefNode {
  if(node.type==="taskImage"){
    if(!omitImages)throw Error("Brief berisi gambar attachment. Konfirmasi untuk menyalin tanpa gambar.");
    return {type:"paragraph",content:[{type:"text",text:"[Gambar tidak disalin]"}]};
  }
  return {...node,...(node.type==="taskItem"?{attrs:{...node.attrs,checked:false}}:{}),...(node.content?{content:node.content.map(child=>duplicateBriefNode(child,omitImages))}:{})};
}
export function duplicateCustomValue(type: string, value: unknown): unknown {
  if(type==="PERSON"&&value&&typeof value==="object"&&!Array.isArray(value))return (value as {id?:unknown}).id;
  return value;
}
export function matchesDuplicateAudit(raw: unknown, sourceTaskId: string, request: TaskDuplicateRequest): boolean {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return false;
  const d=raw as Record<string,unknown>;
  return d.type==="TASK_DUPLICATED"&&d.sourceTaskId===sourceTaskId&&d.title===request.title&&d.sourceVersion===request.expectedUpdatedAt&&d.omitBriefImages===request.omitBriefImages;
}
