import { normalizeBriefDocument, briefImageIds, type BriefNode } from "./brief-document";
import { normalizeTaskReferences } from "./task-brief";
import { checkPlatformCategories, id, label, nameKey, normalizeValue, object, type Field, type Value } from "./custom-field-contract";

export type TemplatePriority = "LOW" | "MEDIUM" | "HIGH";
export type TemplateConfig = { title:string; description:string; priority:TemplatePriority; briefDocument:BriefNode|null; referenceUrls:string[]; checklist:string[]; customValues:{fieldId:string;value:Value}[] };
export function templateName(raw:unknown) { const name=label(raw); return {name,nameKey:nameKey(name)}; }
export function templateVersion(raw:unknown):number {
  if(typeof raw!=="string"||!Number.isFinite(Date.parse(raw))||new Date(raw).toISOString()!==raw) throw Error("Versi template tidak valid. Muat ulang.");
  return Date.parse(raw);
}
export function templateSelection(rawId:unknown,rawVersion:unknown) {
  if(rawId===undefined&&rawVersion===undefined) return null;
  return {id:id(rawId),version:templateVersion(rawVersion)};
}
export function assertTemplateVersion(version:number,actual:Date) { if(version!==actual.getTime())throw Error("Template telah berubah. Pilih ulang template."); }
export function canReadTemplate(archivedAt:Date|null,canManage:boolean){return !archivedAt||canManage;}
function resetChecks(node:BriefNode):BriefNode {
  return {...node,...(node.type==="taskItem"?{attrs:{checked:false}}:{}),...(node.content?{content:node.content.map(resetChecks)}:{})};
}
export function normalizeTemplateConfig(raw:unknown,fields:Field[]):TemplateConfig {
  const body=object(raw);
  if(JSON.stringify(raw).length>200_000||Object.keys(body).some(k=>!["title","description","priority","briefDocument","referenceUrls","checklist","customValues"].includes(k)))throw Error("Konfigurasi template tidak valid atau terlalu besar.");
  const title=label(body.title,200);if(title.length<2)throw Error("Judul task minimal 2 karakter.");
  if(typeof body.description!=="string"||body.description.length>20000||body.description.includes("\u0000"))throw Error("Deskripsi maksimal 20.000 karakter.");
  const priority=body.priority as TemplatePriority;if(!["LOW","MEDIUM","HIGH"].includes(priority))throw Error("Priority tidak valid.");
  const normalized=normalizeBriefDocument(body.briefDocument);
  if(briefImageIds(normalized.document).length)throw Error("Template tidak boleh menyimpan gambar attachment milik task.");
  const briefDocument=normalized.document?resetChecks(normalized.document):null;
  const referenceUrls=normalizeTaskReferences(body.referenceUrls);
  if(!Array.isArray(body.checklist)||body.checklist.length>50)throw Error("Checklist maksimal 50 item.");
  const checklist=body.checklist.map(v=>label(v,500));
  if(!Array.isArray(body.customValues)||body.customValues.length>100)throw Error("Custom field defaults maksimal 100.");
  const seen=new Set<string>();
  const customValues:{fieldId:string;value:Value}[]=[];
  for(const item of body.customValues){
    const entry=object(item);if(Object.keys(entry).some(k=>k!=="fieldId"&&k!=="value"))throw Error("Custom field default tidak valid.");
    const fieldId=id(entry.fieldId);if(seen.has(fieldId))throw Error("Custom field duplikat.");seen.add(fieldId);
    const field=fields.find(f=>f.id===fieldId&&!f.archivedAt);if(!field)throw Error("Custom field template tidak tersedia atau diarsipkan.");
    if(field.type==="PERSON")throw Error("Person harus dipilih pada task setelah dibuat.");
    const value=normalizeValue(field,entry.value);if(value!==null)customValues.push({fieldId,value});
  }
  checkPlatformCategories(fields,new Map(customValues.map(v=>[v.fieldId,v.value])));
  return {title,description:body.description.trim(),priority,briefDocument,referenceUrls,checklist,customValues};
}
export function templateRequirements(config:TemplateConfig){return {update:!!config.briefDocument||config.referenceUrls.length>0||config.customValues.length>0,checklist:config.checklist.length>0};}
