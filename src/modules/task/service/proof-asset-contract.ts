export const MAX_FILE_BYTES=5*1024*1024, MAX_TASK_BYTES=25*1024*1024, MAX_ANNOTATIONS=100;
export type ProofMime='image/jpeg'|'image/png'|'image/webp'|'application/pdf';
export type FileInput={originalname:string;mimetype:string;size:number;buffer:Uint8Array};
export function assetInput(file:FileInput){
 const name=file.originalname.trim();if(!name||name.length>180||/[\\/\u0000-\u001f\u007f]/.test(name))throw Error('Nama file tidak valid.');
 const b=file.buffer;if(!(b instanceof Uint8Array)||!Number.isInteger(file.size)||file.size!==b.length||b.length<12||b.length>MAX_FILE_BYTES)throw Error('Ukuran file tidak valid (maksimal 5 MiB).');
 const at=(i:number,s:string)=>[...s].every((c,j)=>b[i+j]===c.charCodeAt(0));
 const mime:ProofMime|null=b[0]===255&&b[1]===216&&b[2]===255?'image/jpeg':b[0]===137&&at(1,'PNG')&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10?'image/png':at(0,'RIFF')&&at(8,'WEBP')?'image/webp':at(0,'%PDF-')?'application/pdf':null;
 if(!mime||mime!==file.mimetype)throw Error('Format file harus JPG, PNG, WEBP, atau PDF yang sesuai signature.');
 const extensions:Record<ProofMime,RegExp>={'image/jpeg':/\.jpe?g$/i,'image/png':/\.png$/i,'image/webp':/\.webp$/i,'application/pdf':/\.pdf$/i};if(!extensions[mime].test(name))throw Error('Ekstensi file tidak sesuai format.');
 return {fileName:name,mimeType:mime,sizeBytes:b.length,bytes:b};
}
export function proofVersion(raw:unknown){if(typeof raw!=='string'||! /^(?:[1-9]|[1-9][0-9]|100)$/.test(raw))throw Error('Versi review tidak valid.');return Number(raw);}
export function multipartSubmission(raw:unknown){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Submission tidak valid.');const r=raw as Record<string,unknown>;if(Object.keys(r).some(k=>!['expectedVersion','content'].includes(k))||typeof r.expectedVersion!=='string'||! /^(?:0|[1-9]|[1-9][0-9]|100)$/.test(r.expectedVersion))throw Error('Submission tidak valid.');return {expectedVersion:Number(r.expectedVersion),content:r.content};}
export function annotationInput(raw:unknown){if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Annotation tidak valid.');const r=raw as Record<string,unknown>;if(Object.keys(r).some(k=>!['x','y','comment'].includes(k))||typeof r.x!=='number'||typeof r.y!=='number'||!Number.isInteger(r.x)||!Number.isInteger(r.y)||r.x<0||r.x>10000||r.y<0||r.y>10000||typeof r.comment!=='string')throw Error('Koordinat atau komentar tidak valid.');const comment=r.comment.trim();if(!comment||comment.length>1000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(comment))throw Error('Feedback wajib diisi, maksimum 1000 karakter.');return {x:r.x,y:r.y,comment};}
export function assertAssetBudget(existing:number,added:number){if(!Number.isSafeInteger(existing)||existing<0||!Number.isSafeInteger(added)||added<=0||added>MAX_FILE_BYTES||existing+added>MAX_TASK_BYTES)throw Error('Batas total file proof 25 MiB per task tercapai.');}
export function assertAnnotationCapacity(n:number){if(!Number.isSafeInteger(n)||n<0||n>=MAX_ANNOTATIONS)throw Error('Batas annotation per versi tercapai.');}
