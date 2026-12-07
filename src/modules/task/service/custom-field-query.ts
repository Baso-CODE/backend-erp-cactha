import { Prisma } from "@prisma/client";
import { ApiError } from "../../../utils/api-error";
import { id, type Field } from "./custom-field-contract";
import { parseCustomFilters, sortColumn, type Filter } from "./custom-field-query-contract";
export const customListInclude = {where:{field:{archivedAt:null}},select:{fieldId:true,value:true}} as const;
function condition(filter:Filter,field:Field):Prisma.TaskWhereInput {
 const key={fieldId:filter.fieldId};
 if(filter.op==="empty")return {customFieldValues:{none:key}};
 if(filter.op==="not_empty")return {customFieldValues:{some:key}};
 const v=filter.value;
 let predicate:Prisma.TaskCustomFieldValueWhereInput;
 if(filter.op==="has")predicate={optionIds:{has:v as string}};
 else if(field.type==="NUMBER")predicate={numberValue:filter.op==="gt"?{gt:v as number}:filter.op==="lt"?{lt:v as number}:{equals:v as number}};
 else if(field.type==="DATE")predicate={dateValue:filter.op==="gt"?{gt:v as string}:filter.op==="lt"?{lt:v as string}:{equals:v as string}};
 else if(field.type==="CHECKBOX")predicate={booleanValue:{equals:v as boolean}};
 else {const literal=(v as string).replace(/[\\%_]/g,"\\$&");predicate={textValue:filter.op==="contains"?{contains:literal,mode:"insensitive"}:{equals:literal,mode:"insensitive"}};}
 return {customFieldValues:{some:{...key,...predicate}}};
}
export function customQueryPlan(fields:Field[],raw:unknown,sortId:unknown,direction:"asc"|"desc",base:Prisma.TaskWhereInput){
 try{
  const filters=parseCustomFilters(raw,fields);
  const sort=sortId===undefined||sortId===""?null:fields.find(f=>f.id===id(sortId)&&!f.archivedAt);
  if(sortId&& !sort)throw Error("Field sorting tidak ditemukan atau diarsipkan.");
  const where:Prisma.TaskWhereInput={AND:[base,...filters.map(f=>condition(f,fields.find(x=>x.id===f.fieldId)!))]};
  const order:Prisma.TaskCustomFieldValueOrderByWithRelationInput[]=sort?[{[sortColumn(sort.type)]:{sort:direction,nulls:"last"}},{taskId:"asc"}]:[];
  return {where,sort,order};
 }catch(e){throw new ApiError(e instanceof Error?e.message:"Query custom tidak valid.",400);}
}
// Query only one page from the value index, then the missing-value partition. No all-task fetch.
export async function customSortedIds(tx:Prisma.TransactionClient,where:Prisma.TaskWhereInput,fieldId:string,order:Prisma.TaskCustomFieldValueOrderByWithRelationInput[],skip:number,take:number){
 const filledWhere:Prisma.TaskCustomFieldValueWhereInput={fieldId,task:where};
 const filled=await tx.taskCustomFieldValue.count({where:filledWhere});
 const rows=skip<filled?await tx.taskCustomFieldValue.findMany({where:filledWhere,orderBy:order,skip,take,select:{taskId:true}}):[];
 const ids=rows.map(r=>r.taskId);
 if(ids.length<take){const missing=await tx.task.findMany({where:{AND:[where,{customFieldValues:{none:{fieldId}}}]},orderBy:{id:"asc"},skip:Math.max(0,skip-filled),take:take-ids.length,select:{id:true}});ids.push(...missing.map(r=>r.id));}
 return ids;
}
