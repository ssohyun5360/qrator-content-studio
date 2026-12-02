import test from 'node:test';
import assert from 'node:assert/strict';
import {authenticated,session,validate,nextRecord,path} from '../lib/core.mjs';
import {STATUS,normalizeStatus,statusLabel} from '../public/client-helpers.mjs';
import {buildHomeqPrompt,homeqWeeklySchema,validateHomeqWeek} from '../lib/homeq-weekly.mjs';
import {S3Client} from '@aws-sdk/client-s3';
const env={STUDIO_PASSWORD:'test-password-123456789',SESSION_SECRET:'x'.repeat(40),AWS_REGION:'ap-northeast-2',S3_BUCKET:'test-bucket',APP_ORIGIN:'https://studio.example'};
Object.assign(process.env,env);
const record={slug:'head-office',title:'본점 이전',category:'본점 이전',html:'<h1>본점 이전</h1>',assets:[],status:'draft',author:'작성자'};
test('session rejects altered, expired and password-rotated cookies',()=>{const token=session(env,1000);assert.ok(authenticated('studio_session='+token,env,2000));assert.equal(authenticated('studio_session='+token+'x',env,2000),false);assert.equal(authenticated('studio_session='+token,env,50_000_000),false);assert.equal(authenticated('studio_session='+token,{...env,STUDIO_PASSWORD:'changed'},2000),false);});
test('rejects traversal, duplicate assets, invalid status and excess HTML',()=>{assert.throws(()=>path('../secret'));assert.throws(()=>validate({...record,status:'unknown'}));assert.throws(()=>validate({...record,html:'a'.repeat(2_000_001)}));assert.throws(()=>validate({...record,assets:[{path:'index.html',base64:''}]}));});
test('콘텐츠 유형은 기본 등기가이드이며 세 유형만 저장한다',()=>{assert.equal(validate(record).contentType,'guide');assert.equal(validate({...record,contentType:'workbook'}).contentType,'workbook');assert.throws(()=>validate({...record,contentType:'unknown'}),{status:400});});
test('게시 상태 메뉴는 네 단계만 보이고 예전 완료·전달 상태는 작성 중으로 읽고 저장한다',()=>{
 assert.deepEqual(Object.values(STATUS),['작성 중','게시 예정','게시 중','비공개']);
 for(const old of ['needs_changes','ready','completed','delivered']){
  assert.equal(normalizeStatus(old),'draft');assert.equal(statusLabel(old),'작성 중');assert.equal(validate({...record,status:old}).status,'draft');
 }
 for(const active of ['draft','scheduled','published','private'])assert.equal(validate({...record,status:active}).status,active);
 assert.equal(statusLabel('published'),'게시 중');
});
test('concurrent edit refuses stale revision and preserves trusted history',()=>{const first=nextRecord(record,null,null);const next=nextRecord({...record,history:[{revision:'fake'}]},first,first.revision);assert.equal(next.history.length,1);assert.equal(next.history[0].revision,first.revision);assert.throws(()=>nextRecord(record,first,'stale'),{status:409});assert.throws(()=>nextRecord(record,{...first,deletedAt:'now'},first.revision),{status:409});});
test('HomeQ weekly prompt and output contract are constrained',()=>{assert.equal(validateHomeqWeek('2026-W47'),'2026-W47');assert.throws(()=>validateHomeqWeek('2026-W99'),{status:400});const prompt=buildHomeqPrompt({targetWeek:'2026-W47',topicCount:3,writingRules:'공식 자료를 확인합니다.',today:'2026년 11월 20일'});assert.match(prompt,/반드시 웹 검색/);assert.match(prompt,/서로 겹치지 않는 주제 3개/);const parsed=homeqWeeklySchema(1).safeParse({targetWeek:'2026-W47',cover:{titleLine1:'이번 주',titleLine2:'부동산 뉴스',subtitle:'핵심 이슈를 정리했어요',imagePrompt:'도심 아파트를 자연스럽게 촬영한 세로형 실사 사진'},topics:[{order:1,category:'전월세',titleLine1:'전세 시장',titleLine2:'변화를 살펴봐요',keySentence:'최근 전세 시장의 핵심 변화를 수치로 정리했어요.',bodyLines:['공식 통계에서 변화를 확인했어요.','최근 발표 수치를 기준으로 정리했어요.','2030 임차 시장에도 영향을 줄 수 있어요.'],sourceName:'국토교통부',sourceTitle:'주택 통계 발표 자료',sourceDate:'2026. 11. 20.',sourceUrl:'https://www.molit.go.kr/',imagePrompt:'서울 아파트 단지를 자연광 아래 촬영한 세로형 실사 사진, 글자와 로고 없음'}],instagramCaption:'이번 주 부동산 시장의 핵심 변화를 전월세와 청약, 첫 내 집 마련 관점에서 차근차근 정리했어요.',hashtags:['#홈큐','#부동산뉴스','#전월세','#청약','#내집마련'],reviewNotes:[]});assert.equal(parsed.success,true);});
const store=new Map();let counter=0;
S3Client.prototype.send=async function(command){const p=command.input;switch(command.constructor.name){case 'GetObjectCommand':{const r=store.get(p.Key);if(!r)throw Object.assign(new Error(),{name:'NoSuchKey'});return {ETag:r.etag,Body:{transformToString:async()=>r.body}};}case 'PutObjectCommand':{const old=store.get(p.Key);if((p.IfNoneMatch&&old)||(p.IfMatch&&old?.etag!==p.IfMatch))throw {$metadata:{httpStatusCode:412}};store.set(p.Key,{etag:String(++counter),body:p.Body});return {};}case 'ListObjectsV2Command':return {Contents:[...store.keys()].filter(k=>k.startsWith(p.Prefix)).map(Key=>({Key}))};default:throw new Error(command.constructor.name);}};
const {default:handler}=await import('../api/studio.js');
async function call(op,{method='GET',body={},cookie='',origin=env.APP_ORIGIN,query={}}={}){const r={headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(d){this.data=d;return this;}};await handler({method,query:{op,...query},body,headers:{cookie,origin,'x-vercel-forwarded-for':'192.0.2.1'}},r);return r;}
test('API authorization, CSRF, save/list/history/trash/restore workflow',async()=>{
 assert.equal((await call('list')).code,401);
 assert.equal((await call('login',{method:'POST',origin:'https://evil.example',body:{password:env.STUDIO_PASSWORD}})).code,403);
 assert.equal((await call('login',{method:'POST',body:{password:'wrong'}})).code,401);
 const login=await call('login',{method:'POST',body:{password:env.STUDIO_PASSWORD}});assert.equal(login.code,200);assert.match(login.headers['Set-Cookie'],/HttpOnly; Secure; SameSite=Strict/);const cookie=login.headers['Set-Cookie'];
 assert.equal((await call('getSettings',{cookie})).data.settings,null);
 const settings=await call('saveSettings',{method:'POST',cookie,body:{settings:{writingRules:'공식 자료를 확인하고 해요체로 작성합니다.'},expectedRevision:null}});assert.equal(settings.code,200);assert.equal(settings.data.settings.ruleVersion,'v1.2');
 assert.equal((await call('getSettings',{cookie})).data.settings.writingRules,'공식 자료를 확인하고 해요체로 작성합니다.');
 assert.equal((await call('saveSettings',{method:'POST',cookie,body:{settings:{writingRules:'다른 규칙을 적용합니다.'},expectedRevision:'stale'}})).code,409);
 const homeq=await call('saveHomeqSettings',{method:'POST',cookie,body:{settings:{weekday:'수',time:'09:00',topicCount:3,writingRules:'공식 자료를 교차 확인하고 기존 피그마 카드뉴스 서식을 유지합니다.'},expectedRevision:null}});assert.equal(homeq.code,200);assert.equal(homeq.data.settings.topicCount,3);
 assert.equal((await call('getHomeqSettings',{cookie})).data.settings.templateName,'주간뉴스(기존ver.)');
 assert.equal((await call('getHomeqWeekly',{cookie,query:{week:'2026-W47'}})).data.item,null);
 assert.equal((await call('generateHomeqWeekly',{cookie})).code,405);
 const first=await call('save',{method:'POST',cookie,body:{record}});assert.equal(first.code,200);
 const second=await call('save',{method:'POST',cookie,body:{record:{...record,title:'수정'},expectedRevision:first.data.revision}});assert.equal(second.code,200);
 assert.equal((await call('save',{method:'POST',cookie,body:{record,expectedRevision:first.data.revision}})).code,409);
 const old=await call('version',{cookie,query:{slug:record.slug,revision:first.data.revision}});assert.equal(old.data.title,record.title);
 const listing=await call('list',{cookie});assert.equal(listing.data.items.length,1);assert.equal(listing.data.items[0].html,undefined);
 assert.equal((await call('delete',{cookie,query:{slug:record.slug}})).code,405);
 assert.equal((await call('delete',{method:'POST',cookie,body:{slug:record.slug,expectedRevision:second.data.revision}})).code,200);
 assert.equal((await call('list',{cookie})).data.items.length,0);
 assert.equal((await call('list',{cookie,query:{trash:'1'}})).data.items.length,1);
 assert.equal((await call('restore',{method:'POST',cookie,body:{slug:record.slug,expectedRevision:second.data.revision}})).code,200);
 assert.equal((await call('list',{cookie})).data.items.length,1);
});
test('login attempts limited in persistent store',async()=>{store.clear();for(let i=0;i<10;i++)assert.equal((await call('login',{method:'POST',body:{password:'wrong'}})).code,401);assert.equal((await call('login',{method:'POST',body:{password:'wrong'}})).code,429);});
test('목록의 한 글 상태만 저장하고 요청 주소와 본문 주소가 다르면 다른 글을 수정하지 않는다',async()=>{
 store.clear();const cookie='studio_session='+session(env);
 const first=(await call('save',{method:'POST',cookie,body:{record:{...record,slug:'older-post'}}})).data;
 const newest=(await call('save',{method:'POST',cookie,body:{record:{...record,slug:'newer-post'}}})).data;
 const changed=await call('save',{method:'POST',cookie,query:{slug:'older-post'},body:{record:{...first,status:'scheduled'},expectedRevision:first.revision}});
 assert.equal(changed.code,200);assert.equal(changed.data.slug,'older-post');assert.equal(changed.data.status,'scheduled');
 assert.equal((await call('get',{cookie,query:{slug:'newer-post'}})).data.status,'draft');
 const mismatch=await call('save',{method:'POST',cookie,query:{slug:'newer-post'},body:{record:{...first,status:'published'},expectedRevision:newest.revision}});
 assert.equal(mismatch.code,400);assert.equal((await call('get',{cookie,query:{slug:'newer-post'}})).data.status,'draft');
});
test('ZIP export preserves all selected articles and nested asset paths',async()=>{const {exportFolder}=await import('../public/client-helpers.mjs');const {default:JSZip}=await import('jszip');const r={...record,tags:[],entryPath:'nested/index.html',assets:[{path:'nested/assets/a.png',mime:'image/png',base64:'aGk='}]};const bytes=await exportFolder([r,{...r,slug:'director-change'}],JSZip);const zip=await JSZip.loadAsync(bytes);assert.ok(zip.file('qrator-guides/articles/head-office/source/nested/index.html'));assert.ok(zip.file('qrator-guides/articles/director-change/source/nested/assets/a.png'));const manifest=JSON.parse(await zip.file('qrator-guides/manifest.json').async('string'));assert.equal(manifest.count,2);assert.equal(await zip.file('qrator-guides/articles/head-office/source/nested/assets/a.png').async('string'),'hi');});
