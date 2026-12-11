import {UUID} from './timeline-contract';
export function allocationInput(rawId:unknown,raw:unknown){
 if(typeof rawId!=='string'||!UUID.test(rawId)||!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Input alokasi tidak valid.');
 const r=raw as Record<string,unknown>;
 if(Object.keys(r).some(k=>!['assigneeId','expectedUpdatedAt'].includes(k)))throw Error('Properti alokasi tidak dikenal.');
 if(typeof r.assigneeId!=='string'||!UUID.test(r.assigneeId))throw Error('Resource tujuan tidak valid.');
 if(typeof r.expectedUpdatedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.expectedUpdatedAt))throw Error('Versi task tidak valid.');
 const version=new Date(r.expectedUpdatedAt);if(!Number.isFinite(version.getTime())||version.toISOString()!==r.expectedUpdatedAt)throw Error('Versi task tidak valid.');
 return {id:rawId.toLowerCase(),assigneeId:r.assigneeId.toLowerCase(),expectedUpdatedAt:version};
}
