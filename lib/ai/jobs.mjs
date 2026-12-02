import {randomBytes} from 'node:crypto';
import {read,write,remove,listPrefix} from '../storage.mjs';
import {fail} from '../core.mjs';

export const JOB_PREFIX='studio/jobs/';
const ID_PATTERN=/^\d{14}-[0-9a-f]{8}$/;

export function jobId(value){
 if(typeof value!=='string'||!ID_PATTERN.test(value))fail(400,'작업 번호가 올바르지 않습니다.');
 return value;
}

const keyOf=id=>JOB_PREFIX+jobId(id)+'.json';

export function newJob({stepNames,input,meta={},now=new Date()}){
 const iso=now.toISOString();
 return {
  id:iso.replace(/\D/g,'').slice(0,14)+'-'+randomBytes(4).toString('hex'),
  status:'pending',createdAt:iso,updatedAt:iso,input,meta,
  steps:stepNames.map(name=>({name,status:'pending',attempts:0,error:null,startedAt:null,finishedAt:null,leaseUntil:null})),
  outputs:{},result:null
 };
}

export async function createJob(job){await write(keyOf(job.id),job);return job;}

export async function loadJob(id){
 const found=await read(keyOf(id));
 if(!found)fail(404,'작업을 찾을 수 없습니다.');
 return found;
}

const denied=e=>e?.name==='AccessDenied'||e?.Code==='AccessDenied'||e?.$metadata?.httpStatusCode===403;

// 실패한 작업만 지울 수 있다. 진행 중이거나 완료된 작업은 지우지 않는다(완료된 작업의 글은 별도 기록이다).
// 저장소에 삭제 권한(s3:DeleteObject)이 없으면 기록은 두고 목록에서만 숨긴다(쓰기 권한만으로 처리된다).
export async function deleteFailedJob(id){
 const {value,etag}=await loadJob(id);
 if(value.status!=='failed')fail(409,'실패한 작업만 삭제할 수 있습니다.');
 if(value.dismissedAt)return {id:value.id,hidden:true};
 try{await remove(keyOf(id));}
 catch(e){
  if(!denied(e))throw e;
  console.error('AI job delete not permitted; hiding instead');
  await saveJob({...value,dismissedAt:new Date().toISOString()},etag);
  return {id:value.id,hidden:true};
 }
 return {id:value.id};
}

export async function saveJob(job,etag){
 job.updatedAt=new Date().toISOString();
 await write(keyOf(job.id),job,etag);
}

export async function recentJobs(limit=20){
 const keys=(await listPrefix(JOB_PREFIX))
  .filter(k=>ID_PATTERN.test(k.slice(JOB_PREFIX.length,-'.json'.length)))
  .sort().reverse().slice(0,limit+20);// 숨김 처리된 작업이 섞여 있어도 limit 개를 채우려고 조금 더 읽는다
 const found=await Promise.all(keys.map(k=>read(k)));
 return found.filter(Boolean).map(f=>f.value).filter(job=>!job.dismissedAt).slice(0,limit);
}
