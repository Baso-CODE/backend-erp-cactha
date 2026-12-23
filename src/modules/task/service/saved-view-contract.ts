import { id, label, nameKey, object, version, type Field } from "./custom-field-contract";
import { parseCustomFilters } from "./custom-field-query-contract";
import { TIMELINE_KEYS, validateTimelinePreferences } from "./timeline-contract";

export type ViewVisibility = "PERSONAL" | "SHARED";
export type ColumnSnapshot = { order:string[]; hidden:string[]; widths:Record<string,number> };
export type SavedViewConfig = { params:Record<string,string>; columns:{builtin:ColumnSnapshot;custom:ColumnSnapshot} };
const BUILTIN=["title","status","priority","project","assignee","startDate","dueDate","createdAt","updatedAt","subtasks","comments","attachments"];
const PARAMS=["view","q","status","priority","unreadOnly","projectId","clientId","assigneeId","sortBy","sortOrder","customFilters","customSortId","customSortOrder",...TIMELINE_KEYS];
const ENUMS:Record<string,readonly string[]>={view:["table","board","list","calendar","timeline"],status:["ALL","TODO","IN_PROGRESS","REVIEW","BLOCKED","COMPLETED"],priority:["ALL","LOW","MEDIUM","HIGH"],sortBy:["createdAt","dueDate","position"],sortOrder:["asc","desc"],customSortOrder:["asc","desc"],unreadOnly:["true"]};
function requireKeys(value:Record<string,unknown>,allowed:readonly string[]){if(Object.keys(value).some(k=>!allowed.includes(k)))throw Error("Properti konfigurasi tidak dikenal.");}
function columns(raw:unknown,allowed:string[]):ColumnSnapshot{
 const v=object(raw);requireKeys(v,["order","hidden","widths"]);
 const list=(value:unknown)=>{if(!Array.isArray(value)||value.length>allowed.length||value.some(x=>typeof x!=="string"||!allowed.includes(x))||new Set(value).size!==value.length)throw Error("Daftar kolom tidak valid.");return value as string[];};
 const order=list(v.order),hidden=list(v.hidden);const input=object(v.widths),widths:Record<string,number>={};
 if(Object.keys(input).length>allowed.length)throw Error("Lebar kolom tidak valid.");
 for(const [key,w] of Object.entries(input)){if(!allowed.includes(key)||typeof w!=="number"||!Number.isInteger(w)||w<96||w>800)throw Error("Lebar kolom tidak valid.");widths[key]=w;}
 if(allowed===BUILTIN&&hidden.includes("title"))throw Error("Task Name tidak dapat disembunyikan.");
 return {order,hidden,widths};
}
export function normalizeViewConfig(raw:unknown,fields:Field[]):SavedViewConfig{
 const v=object(raw);requireKeys(v,["params","columns"]);
 if(JSON.stringify(v).length>40000)throw Error("Konfigurasi terlalu besar.");
 const input=object(v.params);requireKeys(input,PARAMS);const params:Record<string,string>={};
 for(const key of PARAMS){const val=input[key];if(val===undefined||val==="")continue;if(typeof val!=="string")throw Error("Parameter view tidak valid.");
  if(Object.prototype.hasOwnProperty.call(ENUMS,key)&&!ENUMS[key].includes(val))throw Error("Pilihan view tidak valid.");
  if(["projectId","clientId","assigneeId","customSortId"].includes(key))params[key]=id(val);
  else if(key==="q"){if(val.length>200||/[\u0000-\u001f\u007f]/.test(val))throw Error("Pencarian tidak valid.");params[key]=val;}
  else if(key==="customFilters"){const filters=parseCustomFilters(val,fields);if(filters.length)params[key]=JSON.stringify(filters);}
  else params[key]=val;
 }
 if(params.view==="timeline"){validateTimelinePreferences(params);delete params.sortBy;delete params.sortOrder;}else if(TIMELINE_KEYS.some(k=>params[k]))throw Error("Timeline settings hanya berlaku pada Timeline View.");
 if(!["table","calendar"].includes(params.view??"table")&&(params.customFilters||params.customSortId||params.customSortOrder))throw Error("Custom filters dan sort hanya berlaku pada Table atau Calendar View.");
 if(params.customSortId){if(!fields.some(f=>f.id===params.customSortId&&!f.archivedAt))throw Error("Custom sort field tidak tersedia.");params.customSortOrder??="asc";}
 else delete params.customSortOrder;
 const c=object(v.columns);requireKeys(c,["builtin","custom"]);
 return {params,columns:{builtin:columns(c.builtin,BUILTIN),custom:columns(c.custom,fields.map(f=>f.id))}};
}
export function viewName(raw:unknown){const name=label(raw,80);if(nameKey(name)==="all tasks")throw Error("Nama All Tasks dicadangkan.");return {name,nameKey:nameKey(name)};}
export function visibility(raw:unknown):ViewVisibility{if(raw!=="PERSONAL"&&raw!=="SHARED")throw Error("Visibilitas view tidak valid.");return raw;}
export function canEditView(view:{ownerId:string;visibility:string},actorId:string,canManageShared:boolean){return view.visibility==="PERSONAL"?view.ownerId===actorId:view.visibility==="SHARED"&&canManageShared;}
export function canReadView(view:{ownerId:string;visibility:string},actorId:string){return view.visibility==="SHARED"||(view.visibility==="PERSONAL"&&view.ownerId===actorId);}
export function scopeKey(actorId:string,kind:ViewVisibility){return kind==="SHARED"?"shared":`personal:${actorId}`;}
export function assertVersion(expected:unknown,updatedAt:Date){if(version(expected)!==updatedAt.getTime())throw Error("View telah berubah. Muat ulang.");}
