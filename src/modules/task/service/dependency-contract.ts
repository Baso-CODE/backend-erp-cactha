export type DependencyKind = "BLOCKS" | "RELATED";
export type DependencyDirection = "BLOCKING" | "BLOCKED_BY" | "RELATED";
export type Edge = {sourceTaskId:string;targetTaskId:string;kind:DependencyKind};
export const MAX_PROJECT_EDGES=2000;
export const MAX_TASK_EDGES=100;
export function uuid(raw:unknown):string {
  if(typeof raw!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw))throw Error("ID task/dependency tidak valid.");
  return raw.toLowerCase();
}
function object(raw:unknown,allowed:string[]):Record<string,unknown>{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Payload tidak valid.");
  const value=raw as Record<string,unknown>;
  if(Object.keys(value).some(k=>!allowed.includes(k)))throw Error("Field tidak didukung.");
  return value;
}
export function normalizeCreate(rawId:unknown,raw:unknown):Edge {
  const id=uuid(rawId), input=object(raw,["taskId","direction"]),other=uuid(input.taskId);
  if(id===other)throw Error("Task tidak dapat terhubung dengan dirinya sendiri.");
  switch(input.direction){
    case "BLOCKING":return {sourceTaskId:id,targetTaskId:other,kind:"BLOCKS"};
    case "BLOCKED_BY":return {sourceTaskId:other,targetTaskId:id,kind:"BLOCKS"};
    case "RELATED":return {sourceTaskId:id<other?id:other,targetTaskId:id<other?other:id,kind:"RELATED"};
    default:throw Error("Direction tidak valid.");
  }
}
export function normalizeList(raw:unknown){
  const q=object(raw,["page","limit"]);
  const int=(x:unknown,defaultValue:number,max:number)=>{
    if(x===undefined)return defaultValue;
    if(typeof x!=="string"||!/^\d{1,5}$/.test(x)||Number(x)<1||Number(x)>max)throw Error("Pagination tidak valid.");
    return Number(x);
  };
  return {page:int(q.page,1,10000),limit:int(q.limit,20,50)};
}
export function reaches(edges:readonly Edge[],start:string,target:string):boolean{
  const graph=new Map<string,string[]>();
  for(const e of edges){if(e.kind!=="BLOCKS")continue;const children=graph.get(e.sourceTaskId)??[];children.push(e.targetTaskId);graph.set(e.sourceTaskId,children);}
  const stack=[start],seen=new Set<string>();
  while(stack.length){const node=stack.pop()!;if(node===target)return true;if(seen.has(node))continue;seen.add(node);for(const child of graph.get(node)??[])if(!seen.has(child))stack.push(child);}
  return false;
}
export function additionConflict(edges:readonly Edge[],edge:Edge):string|null{
  if(edges.some(e=>e.kind===edge.kind&&e.sourceTaskId===edge.sourceTaskId&&e.targetTaskId===edge.targetTaskId))return "Dependency sudah tersedia.";
  if(edges.length>=MAX_PROJECT_EDGES)return "Batas dependency project tercapai.";
  for(const id of [edge.sourceTaskId,edge.targetTaskId])if(edges.filter(e=>e.sourceTaskId===id||e.targetTaskId===id).length>=MAX_TASK_EDGES)return "Batas dependency task tercapai.";
  if(edge.kind==="BLOCKS"&&reaches(edges,edge.targetTaskId,edge.sourceTaskId))return "Circular dependency tidak diizinkan.";
  return null;
}

export function normalizeDependencyOptions(raw:unknown){
  const q=object(raw,["page","limit","search"]);
  const pagination=normalizeList({page:q.page,limit:q.limit});
  if(q.search!==undefined&&(typeof q.search!=="string"||q.search.length>120))throw Error("Search dependency tidak valid.");
  return {...pagination,search:typeof q.search==="string"?q.search.trim():""};
}

// TD7: a bounded, actor-visible connected component, not a complete project graph.
export const MAX_GRAPH_NODES=60;
export const MAX_GRAPH_EDGES=120;
export type GraphNode={id:string;taskCode:string;title:string;status:string;startDate:Date|null;dueDate:Date|null};
export type GraphEdge=Edge & {id:string};
export type GraphRecord=GraphEdge & {sourceTask:GraphNode;targetTask:GraphNode};
export function visibleComponent(root:GraphNode,records:readonly GraphRecord[]){
  if(records.length>MAX_PROJECT_EDGES)throw Error("Graph yang dapat Anda lihat terlalu besar. Gunakan daftar Dependencies.");
  const adjacent=new Map<string,GraphRecord[]>();
  for(const edge of records){
    if(edge.kind!=="BLOCKS"&&edge.kind!=="RELATED"||edge.sourceTaskId===edge.targetTaskId||edge.sourceTask.id!==edge.sourceTaskId||edge.targetTask.id!==edge.targetTaskId)throw Error("Graph dependency tidak valid.");
    for(const id of [edge.sourceTaskId,edge.targetTaskId]){const list=adjacent.get(id)??[];list.push(edge);adjacent.set(id,list);}
  }
  const nodes=new Map<string,GraphNode>([[root.id,root]]),edges=new Map<string,GraphEdge>();
  const queue=[root.id];
  for(let i=0;i<queue.length;i++){
    for(const edge of adjacent.get(queue[i])??[]){
      if(edges.has(edge.id))continue;
      edges.set(edge.id,{id:edge.id,kind:edge.kind,sourceTaskId:edge.sourceTaskId,targetTaskId:edge.targetTaskId});
      for(const node of [edge.sourceTask,edge.targetTask])if(!nodes.has(node.id)){nodes.set(node.id,node);queue.push(node.id);}
      if(nodes.size>MAX_GRAPH_NODES||edges.size>MAX_GRAPH_EDGES)throw Error("Graph yang dapat Anda lihat terlalu besar. Gunakan daftar Dependencies.");
    }
  }
  // No extra fields from a Prisma row are ever serialized by this helper.
  return {rootId:root.id,nodes:[...nodes.values()].map(n=>({id:n.id,taskCode:n.taskCode,title:n.title,status:n.status,startDate:n.startDate,dueDate:n.dueDate})),edges:[...edges.values()]};
}
