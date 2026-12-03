import test from 'node:test';
import assert from 'node:assert/strict';
import {session} from '../lib/core.mjs';
import {S3Client} from '@aws-sdk/client-s3';

const env={STUDIO_PASSWORD:'test-password-123456789',SESSION_SECRET:'x'.repeat(40),AWS_REGION:'ap-northeast-2',S3_BUCKET:'test-bucket',APP_ORIGIN:'https://studio.example'};
Object.assign(process.env,env);

const store=new Map();let counter=0;
S3Client.prototype.send=async function(command){
 const p=command.input;
 switch(command.constructor.name){
  case 'GetObjectCommand':{const r=store.get(p.Key);if(!r)throw Object.assign(new Error(),{name:'NoSuchKey'});return {ETag:r.etag,Body:{transformToString:async()=>r.body}};}
  case 'PutObjectCommand':{const old=store.get(p.Key);if((p.IfNoneMatch&&old)||(p.IfMatch&&old?.etag!==p.IfMatch))throw {$metadata:{httpStatusCode:412}};store.set(p.Key,{etag:String(++counter),body:p.Body});return {};}
  default:throw new Error(command.constructor.name);
 }
};

const {default:handler}=await import('../api/topic-settings.js');
const {DEFAULTS,CATEGORIES,LIMITS,validateTopicSelection}=await import('../lib/topic-selection.mjs');
const {mirrorTopicSelection,TOPIC_MIRROR_PATH}=await import('../lib/format-mirror.mjs');

const cookie='studio_session='+session(env);
async function call(op,{method='GET',body,ck=cookie,origin=env.APP_ORIGIN}={}){
 const r={headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(d){this.data=d;return this;}};
 await handler({method,query:{op},body,headers:{cookie:ck,origin}},r);return r;
}
const realFetch=globalThis.fetch;
function mockGithub({privateRepo=true,putStatus=200}={}){
 const calls=[];
 globalThis.fetch=async(url,opt={})=>{
  const method=opt.method||'GET';calls.push({url:String(url),method,body:opt.body?JSON.parse(opt.body):null});
  const json=(status,data)=>({ok:status<300,status,json:async()=>data});
  if(String(url).endsWith('/contents/'+TOPIC_MIRROR_PATH))return method==='PUT'?json(putStatus,{}):json(404,{});
  return json(200,{private:privateRepo});
 };
 return calls;
}
const ghEnv={CONTENT_GITHUB_REPO:'owner/guide-content',CONTENT_GITHUB_TOKEN:'ghp_test_token_value'};
const weights=(a,b,c,d,e)=>Object.fromEntries(CATEGORIES.map((name,i)=>[name,[a,b,c,d,e][i]]));

test('기본값: 비중 30·25·25·10·10(합 100), 조회수 반영 켬, 상위 70%, 최소 2편',()=>{
 assert.deepEqual(validateTopicSelection(DEFAULTS),DEFAULTS);
 assert.equal(Object.values(DEFAULTS.categoryWeights).reduce((a,b)=>a+b,0),100);
 assert.equal(DEFAULTS.viewsEnabled,true);assert.equal(DEFAULTS.topRatio,70);assert.equal(DEFAULTS.minPosts,2);
 assert.deepEqual(Object.keys(DEFAULTS.categoryWeights),CATEGORIES);
});

test('잘못된 값은 거부한다(합계≠100·카테고리 누락·범위 밖·글자·모르는 항목)',()=>{
 const bad=input=>assert.throws(()=>validateTopicSelection(input),{status:400});
 bad({categoryWeights:weights(30,25,25,10,11)});
 bad({categoryWeights:weights(30,25,25,10,9)});
 bad({categoryWeights:weights(101,0,0,0,-1)});
 bad({categoryWeights:weights(30,25,25,10,10.5)});
 bad({categoryWeights:{'본점 이전':100}});
 bad({categoryWeights:{...weights(30,25,25,10,10),'기타':0}});
 bad({categoryWeights:[30,25,25,10,10]});
 bad({topRatio:101});bad({topRatio:-5});bad({topRatio:'abc'});bad({topRatio:70.5});bad({topRatio:''});
 bad({minPosts:0});bad({minPosts:6});
 bad({viewsEnabled:'true'});bad({viewsEnabled:1});
 bad({evil:1});bad(null);bad([]);
 assert.equal(validateTopicSelection({topRatio:'80'}).topRatio,80,'숫자 문자열은 정수로 받는다');
 assert.equal(validateTopicSelection({topRatio:0}).topRatio,0);assert.equal(validateTopicSelection({topRatio:100}).topRatio,100);
 assert.equal(LIMITS.topRatio.step,5);
});

test('API: 로그인·출처 확인, 저장 전에는 기본값(v0)',async()=>{
 store.clear();
 assert.equal((await call('get',{ck:''})).code,401);
 assert.equal((await call('save',{method:'POST',body:{},ck:''})).code,401);
 assert.equal((await call('save',{method:'POST',body:{values:{},expectedVersion:0},origin:'https://evil.example'})).code,403);
 const first=await call('get');
 assert.equal(first.code,200);assert.equal(first.data.version,0);assert.deepEqual(first.data.values,DEFAULTS);
 assert.deepEqual(first.data.categories,CATEGORIES);assert.deepEqual(first.data.history,[]);
});

test('API: 저장하면 버전이 오르고 이력이 남으며, 같은 값·오래된 버전·잘못된 값은 처리한다',async()=>{
 store.clear();globalThis.fetch=realFetch;
 const values={categoryWeights:weights(40,20,20,10,10),topRatio:60,viewsEnabled:false};
 const saved=await call('save',{method:'POST',body:{values,expectedVersion:0}});
 assert.equal(saved.code,200);assert.equal(saved.data.version,1);
 assert.deepEqual(saved.data.values.categoryWeights,weights(40,20,20,10,10));
 assert.equal(saved.data.values.topRatio,60);assert.equal(saved.data.values.viewsEnabled,false);assert.equal(saved.data.values.minPosts,2,'안 보낸 항목은 그대로');
 assert.deepEqual(saved.data.history[0].changed.sort(),['상위 주제 비율','조회수 반영','카테고리 비중'].sort());
 assert.equal(saved.data.mirror.ok,false,'GitHub 연결 설정이 없으면 복사만 건너뛴다');
 const same=await call('save',{method:'POST',body:{values,expectedVersion:1}});
 assert.equal(same.data.unchanged,true);assert.equal(same.data.version,1);
 assert.equal((await call('save',{method:'POST',body:{values:{topRatio:70},expectedVersion:0}})).code,409,'오래된 화면에서는 저장 거부');
 assert.equal((await call('save',{method:'POST',body:{values:{categoryWeights:weights(50,50,50,0,0)},expectedVersion:1}})).code,400);
 assert.equal((await call('get')).data.version,1,'거부된 요청은 저장값을 바꾸지 않는다');
});

test('복사: 비공개 저장소의 settings/topic-selection.json 으로 보낸다(실패해도 저장은 성공)',async()=>{
 store.clear();
 const calls=mockGithub();
 const v={version:3,updatedAt:'2026-12-04T00:00:00.000Z',values:DEFAULTS};
 assert.equal((await mirrorTopicSelection({},v)).ok,false);
 const ok=await mirrorTopicSelection(ghEnv,v);
 assert.equal(ok.ok,true);
 const put=calls.find(c=>c.method==='PUT');
 assert.ok(put&&put.url.endsWith('/contents/'+TOPIC_MIRROR_PATH));
 assert.equal(JSON.parse(Buffer.from(put.body.content,'base64').toString()).values.topRatio,70);
 assert.match(put.body.message,/소재 선정 설정 v3/);
 mockGithub({privateRepo:false});
 assert.match((await mirrorTopicSelection(ghEnv,v)).reason,/비공개/);
 mockGithub({putStatus:500});
 assert.equal((await mirrorTopicSelection(ghEnv,v)).ok,false);
 assert.equal((await mirrorTopicSelection({...ghEnv,CONTENT_GITHUB_REPO:'ssohyun5360/qrator-content-studio'},v)).ok,false);
 // 저장 API 에서도 복사 결과가 함께 내려간다
 mockGithub();Object.assign(process.env,ghEnv);
 const saved=await call('save',{method:'POST',body:{values:{minPosts:3},expectedVersion:0}});
 assert.equal(saved.code,200);assert.equal(saved.data.mirror.ok,true);
 delete process.env.CONTENT_GITHUB_REPO;delete process.env.CONTENT_GITHUB_TOKEN;globalThis.fetch=realFetch;
});
