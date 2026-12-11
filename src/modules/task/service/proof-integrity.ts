import {createHash} from 'node:crypto';
import {assetInput} from './proof-asset-contract';
import {ApiError} from '../../../utils/api-error';
export function verifiedProofBytes(asset:{fileName:string;mimeType:string;sizeBytes:number;sha256:string;bytes:Uint8Array}){
 try{const validated=assetInput({originalname:asset.fileName,mimetype:asset.mimeType,size:asset.sizeBytes,buffer:asset.bytes});if(validated.fileName!==asset.fileName||createHash('sha256').update(validated.bytes).digest('hex')!==asset.sha256)throw Error('Invalid digest');return Buffer.from(validated.bytes);}catch{throw new ApiError('Integritas file proof tidak valid.',409);}
}
