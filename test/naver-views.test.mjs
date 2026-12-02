import test from 'node:test';
import assert from 'node:assert/strict';
import {S3Client} from '@aws-sdk/client-s3';
import {session} from '../lib/core.mjs';
import {parseViewsPayload,mergeViews,summarizeViews,applyViews,missingDates,kstDate,emptyViews,VIEWS_KEY} from '../lib/naver-views.mjs';

// 2026-11-30 10:00 KST 기준(어제 = 11-29)
const NOW=Date.parse('2026-11-30T01:00:00Z');
const A='224491091704',B='224488007255',C='224478920294';
const day=(date,posts)=>({date,posts:Object.entries(posts).map(([id,views])=>({id,views}))});

test('수신 검증: 오늘·미래 날짜, 잘못된 글 번호·조회수, 중복 날짜, 너무 많은 날짜를 거부한다',()=>{
 assert.equal(kstDate(NOW),'2026-11-30');
 assert.deepEqual(parseViewsPayload({days:[day('2026-11-29',{[A]:2})]},{now:NOW}),[{date:'2026-11-29',posts:{[A]:2}}]);
 const bad=(days,msg)=>assert.throws(()=>parseViewsPayload({days},{now:NOW}),msg);
 bad([day('2026-11-30',{[A]:1})],/오늘 이후/);
 bad([day('2026-12-01',{[A]:1})],/오늘 이후/);
 bad([day('2026-11-31',{[A]:1})],/날짜 형식/);
 bad([day('11-29',{[A]:1})],/날짜 형식/);
 bad([day('2026-11-29',{abc:1})],/글 번호/);
 bad([day('2026-11-29',{[A]:-1})],/조회수/);
 bad([{date:'2026-11-29',posts:[{id:A,views:1.5}]}],/조회수/);
 bad([day('2026-11-28',{[A]:1}),day('2026-11-28',{[B]:1})],/두 번/);
 assert.throws(()=>parseViewsPayload({},{now:NOW}),/days/);
 assert.throws(()=>parseViewsPayload({days:Array.from({length:61},(_,i)=>day('2026-10-'+String(i%28+1).padStart(2,'0'),{}))},{now:NOW}),/60일/);
});

test('같은 날짜는 덮어쓰고 다른 날짜는 보존한다(같은 값을 다시 보내도 결과가 같다)',()=>{
 const first=mergeViews(emptyViews(),parseViewsPayload({days:[day('2026-11-27',{[A]:5}),day('2026-11-28',{[A]:3,[B]:1})]},{now:NOW}),{blogId:'qrator_kr',now:NOW});
 const again=mergeViews(first,parseViewsPayload({days:[day('2026-11-28',{[A]:3,[B]:1})]},{now:NOW}),{blogId:'qrator_kr',now:NOW});
 assert.deepEqual(again.days,first.days);
 const fixed=mergeViews(first,parseViewsPayload({days:[day('2026-11-28',{[A]:4})]},{now:NOW}),{blogId:'qrator_kr',now:NOW});
 assert.deepEqual(fixed.days['2026-11-28'],{[A]:4},'같은 날짜는 통째로 바뀐다');
 assert.deepEqual(fixed.days['2026-11-27'],{[A]:5},'다른 날짜는 그대로');
 assert.equal(fixed.updatedAt,'2026-11-30T01:00:00.000Z');
});

test('요약: 누적·마지막 집계일·최근 7일을 계산하고 빠진 날짜를 센다',()=>{
 const stored={version:1,blogId:'qrator_kr',updatedAt:'2026-11-30T01:00:00.000Z',days:{
  '2026-11-20':{[A]:10},'2026-11-22':{[A]:1,[B]:2},'2026-11-28':{[A]:4},'2026-11-29':{[A]:2,[C]:7}}};
 assert.deepEqual(missingDates(stored).length,6,'11-21, 11-23~27 중 저장 안 된 날짜');
 const {posts,meta}=summarizeViews(stored);
 assert.deepEqual(posts.get(A),{total:17,last:2,last7:6},'7일 = 11-23~11-29');
 assert.deepEqual(posts.get(B),{total:2,last:0,last7:0});
 assert.deepEqual(posts.get(C),{total:7,last:7,last7:7});
 assert.equal(meta.lastDate,'2026-11-29');assert.equal(meta.firstDate,'2026-11-20');assert.equal(meta.days,4);assert.equal(meta.missingDays,6);
 assert.equal(summarizeViews(emptyViews()),null);
});

test('글 목록에 붙이기: 값이 있으면 그대로, 순위에 안 나온 글은 0, 마지막 집계일 이후 글은 null',()=>{
 const stored={version:1,updatedAt:'x',days:{'2026-11-28':{[A]:4},'2026-11-29':{[A]:2}}};
 const posts=[{id:A,publishedAt:'2026-11-25T01:10:00.000Z'},{id:B,publishedAt:'2026-11-23T01:02:00.000Z'},{id:'224499999999',publishedAt:'2026-11-30T00:30:00.000Z'},{id:'224400000000',publishedAt:null}];
 const out=applyViews(posts,stored);
 assert.deepEqual(out.posts[0].views,{total:6,last:2,last7:6});
 assert.deepEqual(out.posts[1].views,{total:0,last:0,last7:0});
 assert.equal(out.posts[2].views,null,'오늘 올린 글은 아직 집계 전');
 assert.equal(out.posts[3].views,null);
 assert.equal(out.views.lastDate,'2026-11-29');
 const none=applyViews(posts,null);
 assert.equal(none.views,null);assert.strictEqual(none.posts,posts,'저장된 값이 없으면 목록을 그대로 돌려준다');
});

// ── API ──
const env={STUDIO_PASSWORD:'test-password-123456789',SESSION_SECRET:'x'.repeat(40),AWS_REGION:'ap-northeast-2',S3_BUCKET:'test-bucket',APP_ORIGIN:'https://studio.example',NAVER_STATS_TOKEN:'t'.repeat(40)};
Object.assign(process.env,env);
const store=new Map();let counter=0,conflictOnce=false;
S3Client.prototype.send=async function(command){
 const p=command.input;
 switch(command.constructor.name){
  case 'GetObjectCommand':{const r=store.get(p.Key);if(!r)throw Object.assign(new Error(),{name:'NoSuchKey'});return {ETag:r.etag,Body:{transformToString:async()=>r.body}};}
  case 'PutObjectCommand':{
   const old=store.get(p.Key);
   if(conflictOnce&&p.Key===VIEWS_KEY&&old){conflictOnce=false;store.set(p.Key,{etag:String(++counter),body:JSON.stringify({version:1,blogId:'qrator_kr',updatedAt:'z',days:{...JSON.parse(old.body).days,'2026-10-31':{[C]:9}}})});throw {$metadata:{httpStatusCode:412}};}
   if((p.IfNoneMatch&&old)||(p.IfMatch&&old?.etag!==p.IfMatch))throw {$metadata:{httpStatusCode:412}};
   store.set(p.Key,{etag:String(++counter),body:String(p.Body)});return {};}
  case 'ListObjectsV2Command':return {Contents:[...store.keys()].filter(k=>k.startsWith(p.Prefix)).map(Key=>({Key}))};
  default:throw new Error(command.constructor.name);
 }
};
const {default:viewsApi}=await import('../api/naver-views.js');
async function call(handler,{method='POST',body,token=env.NAVER_STATS_TOKEN,cookie,query={}}={}){
 const headers={};if(token)headers.authorization='Bearer '+token;if(cookie)headers.cookie=cookie;
 const r={headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(d){this.data=d;return this;}};
 await handler({method,headers,body,query},r);return r;
}
// 기준 시각을 고정하려면 Date.now 를 바꿔야 하므로, API 테스트는 '어제'를 실제 오늘 기준으로 계산한다.
const yesterday=()=>new Date(Date.now()+9*3_600_000-86_400_000).toISOString().slice(0,10);

test('API: 키가 없거나 틀리면 거부하고, 설정이 없으면 503',async()=>{
 store.clear();
 assert.equal((await call(viewsApi,{method:'GET',token:''})).code,401);
 assert.equal((await call(viewsApi,{method:'GET',token:'wrong'.repeat(10)})).code,401);
 assert.equal((await call(viewsApi,{method:'PUT'})).code,405);
 const saved=process.env.NAVER_STATS_TOKEN;delete process.env.NAVER_STATS_TOKEN;
 assert.equal((await call(viewsApi,{method:'GET'})).code,503);
 process.env.NAVER_STATS_TOKEN='short';assert.equal((await call(viewsApi,{method:'GET'})).code,503);
 process.env.NAVER_STATS_TOKEN=saved;
 assert.equal(store.size,0,'거부된 요청은 아무것도 저장하지 않는다');
});

test('API: 저장 → 날짜 목록 조회, 잘못된 요청은 거부하고 기존 값을 바꾸지 않는다',async()=>{
 store.clear();
 const d=yesterday();
 const r=await call(viewsApi,{body:{blogId:'qrator_kr',days:[{date:d,posts:[{id:A,views:7}]}]}});
 assert.equal(r.code,200);assert.equal(r.data.saved,1);
 const st=await call(viewsApi,{method:'GET'});
 assert.deepEqual(st.data.dates,[d]);assert.equal(st.data.blogId,'qrator_kr');
 assert.equal((await call(viewsApi,{body:{days:[{date:d,posts:[{id:A,views:-5}]}]}})).code,400,'잘못된 값은 거부');
 assert.equal((await call(viewsApi,{body:{blogId:'other_blog',days:[{date:d,posts:[]}]}})).code,400,'다른 블로그 ID 거부');
 assert.equal(JSON.parse(store.get(VIEWS_KEY).body).days[d][A],7,'거부된 요청이 기존 값을 바꾸지 않는다');
});

test('API: 동시에 저장돼 충돌(412)해도 서로의 날짜를 잃지 않는다',async()=>{
 store.clear();
 const d=yesterday();
 await call(viewsApi,{body:{days:[day(new Date(Date.now()+9*3_600_000-3*86_400_000).toISOString().slice(0,10),{[A]:1})]}});
 conflictOnce=true;
 const r=await call(viewsApi,{body:{days:[day(d,{[B]:2})]}});
 assert.equal(r.code,200);
 const days=JSON.parse(store.get(VIEWS_KEY).body).days;
 assert.ok(days[d]&&days['2026-10-31'],'끼어든 쪽의 날짜와 내 날짜가 모두 남는다');
});
