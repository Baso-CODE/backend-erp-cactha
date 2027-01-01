import { isTaskAssignee } from "./task-assignment-scope";
import {proofId,MAX_VERSIONS} from './proof-contract';
export type ReviewerState={reviewerId:string|null;reviewerRevision:number};
export const MAX_REVIEWER_REVISION=2147483647;
export function assignmentRevision(raw:unknown):number{if(typeof raw!=='number'||!Number.isSafeInteger(raw)||raw<0||raw>MAX_REVIEWER_REVISION)throw Error('Revision reviewer tidak valid.');return raw;}
function record(raw:unknown):Record<string,unknown>{if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Payload reviewer tidak valid.');return raw as Record<string,unknown>;}
export function assignmentInput(raw:unknown){const r=record(raw);if(Object.keys(r).length!==3||Object.keys(r).some(k=>!['expectedVersion','expectedReviewerRevision','reviewerId'].includes(k)))throw Error('Payload reviewer tidak valid.');if(typeof r.expectedVersion!=='number'||!Number.isSafeInteger(r.expectedVersion)||r.expectedVersion<1||r.expectedVersion>MAX_VERSIONS)throw Error('Versi review tidak valid.');return {expectedVersion:r.expectedVersion,expectedReviewerRevision:assignmentRevision(r.expectedReviewerRevision),reviewerId:r.reviewerId===null?null:proofId(r.reviewerId)};}
export function splitReviewerRevision(raw:unknown){const {expectedReviewerRevision,...body}=record(raw);return {expectedReviewerRevision:assignmentRevision(expectedReviewerRevision),body};}
export function reviewerMatches(row:ReviewerState|null,actor:string){return !!row&&(row.reviewerId===null||row.reviewerId===actor);}
export function eligibleReviewer(actor:string,submitter:string|null,assignee:readonly string[]|string|null,read:boolean,manage:boolean){return read&&manage&&actor!==submitter&&!isTaskAssignee(actor,assignee);}
export function assignmentVersionMatches(row:ReviewerState|null,expected:number){return !!row&&row.reviewerRevision===expected;}
