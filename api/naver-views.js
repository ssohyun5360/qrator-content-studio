import {equal,fail,MAX_BYTES} from '../lib/core.mjs';
import {read,write} from '../lib/storage.mjs';
import {VIEWS_KEY,mergeViews,parseViewsPayload,viewDates,missingDates} from '../lib/naver-views.mjs';
import {blogIdFrom} from '../lib/naver.mjs';

// 네이버 글별 조회수 수신 API. 로그인된 PC 의 자동화(하루 1회)만 호출한다.
//   GET  /api/naver-views  → 저장된 날짜 목록(어느 날짜를 더 읽어야 하는지 알려 준다)
//   POST /api/naver-views  → {days:[{date:'YYYY-MM-DD', posts:[{id, views}]}]} 날짜별 하루치 저장(같은 날짜는 덮어씀)
// 인증은 NAVER_STATS_TOKEN(32자 이상, Bearer). 글 등록용 CONTENT_UPLOAD_TOKEN 과 별개 키라서, 이 키가 새도 조회수 값만 바뀔 뿐 글은 건드릴 수 없다.
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 const send=(code,data)=>res.status(code).json(data);
 try{
  if(!['GET','POST'].includes(req.method))fail(405,'허용되지 않은 요청입니다.');
  const env=process.env;
  const token=env.NAVER_STATS_TOKEN;
  if(!token||token.length<32||!env.S3_BUCKET||!env.AWS_REGION)fail(503,'조회수 연결 설정이 필요합니다.');
  const authorization=String(req.headers.authorization||'');
  if(!authorization.startsWith('Bearer ')||!equal(authorization.slice(7),token))fail(401,'조회수 연결 키가 올바르지 않습니다.');
  const blogId=blogIdFrom(env);

  if(req.method==='GET'){
   const stored=(await read(VIEWS_KEY))?.value||null;
   return send(200,{blogId,dates:viewDates(stored),missing:missingDates(stored),updatedAt:stored?.updatedAt||null});
  }

  let body=req.body||{};
  if(typeof body==='string'){
   if(Buffer.byteLength(body)>MAX_BYTES)fail(413,'전송 용량이 너무 큽니다.');
   try{body=JSON.parse(body);}catch{fail(400,'잘못된 요청입니다.');}
  }
  if(Buffer.byteLength(JSON.stringify(body))>MAX_BYTES)fail(413,'전송 용량이 너무 큽니다.');
  if(body.blogId&&String(body.blogId)!==blogId)fail(400,'블로그 ID가 설정과 다릅니다.');
  const incoming=parseViewsPayload(body);

  // 동시에 두 번 저장돼도 서로의 날짜를 지우지 않도록 ETag 조건부로 쓰고, 충돌하면 다시 읽어 합쳐 본다.
  for(let attempt=0;attempt<3;attempt++){
   const current=await read(VIEWS_KEY);
   const next=mergeViews(current?.value,incoming,{blogId});
   try{
    await write(VIEWS_KEY,next,current?.etag);
    return send(200,{saved:incoming.length,dates:viewDates(next).length,updatedAt:next.updatedAt});
   }catch(e){if(e.$metadata?.httpStatusCode!==412||attempt===2)throw e;}
  }
 }catch(e){
  if(e.status)return send(e.status,{error:e.message});
  console.error('Naver views request failed',e.name);
  return send(503,{error:'조회수를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.'});
 }
}
