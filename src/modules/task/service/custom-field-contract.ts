export const FIELD_TYPES = ["TEXT","NUMBER","SELECT","MULTI_SELECT","DATE","PERSON","CHECKBOX","URL","EMAIL","PHONE"] as const;
export type FieldType = typeof FIELD_TYPES[number];
export type Option = {id:string; label:string; archived:boolean; platformId?:string};
export type Field = {id:string; name:string; type:string; systemKey:string|null; options:unknown; archivedAt:Date|null};
export type Value = string|number|boolean|string[]|{id:string;label:string};
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function fail(message:string):never {throw new Error(message);}
export function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))fail("Payload tidak valid.");return value as Record<string,unknown>;}
export function id(value:unknown):string{if(typeof value!=="string"||!UUID.test(value))fail("ID tidak valid.");return value.toLowerCase();}
export function version(value:unknown):number{if(typeof value!=="string"||!Number.isFinite(Date.parse(value)))fail("Versi wajib diisi.");return Date.parse(value);}
export function label(value:unknown,max=80):string{if(typeof value!=="string")fail("Nama tidak valid.");const v=value.trim();if(!v||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail("Nama tidak valid.");return v;}
export function nameKey(value:string){return value.normalize("NFKC").toLowerCase();}
const reserved=new Set(["task name","task code","title","name","status","priority","project","client","assignee","start date","due date","created at","updated at","subtasks","comments","attachments","brief","references","description","platform","category","platform category"]);
export function fieldName(value:unknown,system=false){const name=label(value);if(!system&&reserved.has(nameKey(name)))fail("Nama field sudah digunakan oleh properti sistem.");return {name,nameKey:nameKey(name)};}
export function fieldType(value:unknown):FieldType{if(!FIELD_TYPES.includes(value as FieldType))fail("Tipe field tidak valid.");return value as FieldType;}
export function parseOptions(raw:unknown,type:FieldType,systemKey:string|null,platforms:Option[]=[],previous:Option[]=[]):Option[]{
 if(type!=="SELECT"&&type!=="MULTI_SELECT"){if(raw!==undefined&&(!Array.isArray(raw)||raw.length))fail("Tipe ini tidak memiliki pilihan.");return [];}
 if(!Array.isArray(raw)||raw.length>100)fail("Pilihan maksimal 100.");
 const seen=new Set<string>(), names=new Set<string>();const result:Option[]=raw.map(v=>{const o=object(v);const oid=id(o.id),name=label(o.label),archived=o.archived===undefined?false:o.archived;if(typeof archived!=="boolean")fail("Status pilihan tidak valid.");if(seen.has(oid))fail("ID pilihan duplikat.");seen.add(oid);const platformId=systemKey==="PLATFORM_CATEGORY"?id(o.platformId):undefined;if(platformId&&!platforms.some(p=>p.id===platformId))fail("Platform kategori tidak valid.");if(!platformId&&o.platformId!==undefined)fail("Platform hanya berlaku untuk kategori platform.");const key=(platformId??"")+":"+nameKey(name);if(names.has(key))fail("Nama pilihan duplikat.");names.add(key);return {id:oid,label:name,archived,...(platformId?{platformId}:{})};});
 for(const old of previous){const next=result.find(o=>o.id===old.id);if(!next)fail("Pilihan lama tidak boleh dihapus. Arsipkan pilihan tersebut.");if(old.platformId!==next.platformId)fail("Platform pilihan lama tidak dapat diubah.");}
 return result;
}
export function readOptions(field:Field):Option[]{return Array.isArray(field.options)?field.options as Option[]:[];}
export function normalizeValue(field:Field,raw:unknown,old:unknown=null):Value|null{
 if(raw===null)return null; const type=fieldType(field.type);
 if(type==="CHECKBOX"){if(typeof raw!=="boolean")fail("Checkbox harus boolean.");return raw;}
 if(type==="NUMBER"){if(typeof raw!=="number"||!Number.isFinite(raw)||Math.abs(raw)>1e12)fail("Angka tidak valid.");return raw;}
 if(type==="SELECT"||type==="MULTI_SELECT"){const list=type==="SELECT"?[raw]:raw;if(!Array.isArray(list)||list.length>30)fail("Pilihan tidak valid.");const ids=list.map(id);if(new Set(ids).size!==ids.length)fail("Pilihan duplikat.");const historical=Array.isArray(old)?old:[old];for(const oid of ids){const opt=readOptions(field).find(o=>o.id===oid);if(!opt||(opt.archived&&!historical.includes(oid)))fail("Pilihan tidak tersedia.");}return type==="SELECT"?ids[0]:ids.length?ids:null;}
 if(type==="PERSON")return id(raw);
 if(typeof raw!=="string")fail("Nilai harus berupa teks.");const v=raw.trim();if(!v)return null;if(v.length>2000||/[\u0000\u007f]/.test(v))fail("Nilai terlalu panjang atau tidak valid.");
 if(type==="DATE"){if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v||v.startsWith("0000"))fail("Tanggal tidak valid.");}
 if(type==="URL"){try{const u=new URL(v);if(!/^https?:\/\//i.test(v)||!u.hostname||u.username||u.password||/[\s\\\u0000-\u001f]/.test(v))fail("URL tidak valid.");}catch{fail("URL harus HTTP/HTTPS tanpa kredensial.");}}
 if(type==="EMAIL"&&(v.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)))fail("Email tidak valid.");
 if(type==="PHONE"&&(!/^\+?[0-9() .-]{5,40}$/.test(v)||v.replace(/\D/g,"").length<5))fail("Nomor telepon tidak valid.");
 return v;
}
export function checkPlatformCategories(fields:Field[],values:Map<string,unknown>){const p=fields.find(f=>f.systemKey==="PLATFORM"),c=fields.find(f=>f.systemKey==="PLATFORM_CATEGORY");if(!p||!c)return;const platforms=values.get(p.id),cats=values.get(c.id);if(!Array.isArray(cats))return;for(const cid of cats){const option=readOptions(c).find(o=>o.id===cid);if(!option||!Array.isArray(platforms)||!platforms.includes(option.platformId))fail("Kategori harus sesuai platform yang dipilih.");}}
export function indexValue(field:Field,value:Value){let textValue:string|null=null,numberValue:number|null=null,dateValue:string|null=null,booleanValue:boolean|null=null,personId:string|null=null,optionIds:string[]=[];switch(field.type){case "NUMBER":numberValue=value as number;break;case "DATE":dateValue=value as string;break;case "CHECKBOX":booleanValue=value as boolean;break;case "SELECT":case "MULTI_SELECT":optionIds=Array.isArray(value)?value:[value as string];break;case "PERSON":{const p=value as {id:string;label:string};personId=p.id;textValue=p.label;break;}default:textValue=value as string;}return {textValue,numberValue,dateValue,booleanValue,personId,optionIds};}
