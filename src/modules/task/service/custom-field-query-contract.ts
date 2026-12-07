import { id, object, fieldType, type Field, readOptions, normalizeValue } from "./custom-field-contract";
export type FilterOperator = "empty"|"not_empty"|"eq"|"contains"|"gt"|"lt"|"has";
export type Filter = {fieldId:string;op:FilterOperator;value?:string|number|boolean};
export function operators(type:string):FilterOperator[]{
 switch(fieldType(type)){
 case "NUMBER":case "DATE":return ["empty","not_empty","eq","gt","lt"];
 case "SELECT":case "MULTI_SELECT":return ["empty","not_empty","has"];
 case "CHECKBOX":return ["empty","not_empty","eq"];
 default:return ["empty","not_empty","contains","eq"];
 }
}
export function parseCustomFilters(raw:unknown,fields:Field[]):Filter[]{
 if(raw===undefined||raw==="")return [];
 if(typeof raw!=="string"||raw.length>8000)throw Error("Filter custom tidak valid.");
 let data:unknown;try{data=JSON.parse(raw);}catch{throw Error("Filter custom tidak valid.");}
 if(!Array.isArray(data)||data.length>8)throw Error("Maksimal 8 filter custom.");
 return data.map(input=>{
  const r=object(input),fieldId=id(r.fieldId),field=fields.find(f=>f.id===fieldId&&!f.archivedAt);
  if(!field)throw Error("Field filter tidak ditemukan atau diarsipkan.");
  const op=r.op as FilterOperator;if(!operators(field.type).includes(op))throw Error("Operator filter tidak valid.");
  if(op==="empty"||op==="not_empty")return {fieldId,op};
  let value:unknown=r.value;
  if(op==="has"){value=id(value);if(!readOptions(field).some(o=>o.id===value))throw Error("Pilihan filter tidak valid.");}
  else if(field.type==="NUMBER"||field.type==="DATE"||field.type==="CHECKBOX"){value=normalizeValue(field,value);if(value===null)throw Error("Nilai filter wajib diisi.");}
  else {if(typeof value!=="string"||!value.trim()||value.length>200||/[\u0000\u007f]/.test(value))throw Error("Nilai filter tidak valid.");value=value.trim();}
  if(typeof value!=="string"&&typeof value!=="number"&&typeof value!=="boolean")throw Error("Nilai filter tidak valid.");
  return {fieldId,op,value};
 });
}
export function sortColumn(type:string):"numberValue"|"dateValue"|"booleanValue"|"textValue"{
 switch(fieldType(type)){case "NUMBER":return "numberValue";case "DATE":return "dateValue";case "CHECKBOX":return "booleanValue";default:return "textValue";}
}
