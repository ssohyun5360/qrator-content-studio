// 생성 설정 화면의 '소재 선정' 묶음: 카테고리 비중과 조회수 반영 방식을 서버에 저장한다.
const $=id=>document.getElementById(id);
const section=$('automationSettings');
const anchor=document.getElementById('formatSettings')||section?.querySelector('.auto-settings-actions');
if(section&&anchor){
 const state={meta:null,saved:null,busy:false,loaded:false,sticky:false};

 const wrap=document.createElement('div');
 wrap.className='auto-settings fmt-settings topic-settings';wrap.id='topicSettings';
 wrap.innerHTML=`<details open><summary><span>소재 선정</span><strong id="topicSummary">불러오는 중…</strong><small id="topicVersion"></small></summary>
 <div class="auto-settings-body fmt-body">
  <p class="fmt-note">자동 생성이 오늘의 소재를 고르는 방식입니다. <b>카테고리 비중을 먼저 지키고</b>, 그 안에서 네이버 게시 현황의 <b>하루 평균 조회수</b>(누적 조회수 ÷ 게시 후 경과일, 게시 7일 미만 글 제외)를 반영합니다. 조회수 데이터가 없거나 수집에 실패한 날은 기존 방식(우선순위)으로 고릅니다. 저장하면 <b>다음 생성부터</b> 적용됩니다.</p>
  <div class="fmt-grid topic-grid">
   <div class="fmt-col"><h3>카테고리 비중</h3><div id="topicWeights"></div><div class="topic-sum" id="topicSum" role="status"></div></div>
   <div class="fmt-col"><h3>조회수 반영</h3>
    <label class="fmt-row topic-toggle"><span>조회수 반영</span><span class="fmt-num"><input type="checkbox" id="topic_viewsEnabled"><em id="topicViewsState"></em></span></label>
    <label class="fmt-row"><span>상위 주제 비율</span><span class="fmt-num"><input type="number" id="topic_topRatio" inputmode="numeric"><em>%</em></span><small id="topicRange_topRatio"></small></label>
    <p class="topic-help" id="topicRatioHelp"></p>
    <label class="fmt-row"><span>주제별 최소 글 수</span><span class="fmt-num"><input type="number" id="topic_minPosts" inputmode="numeric"><em>편</em></span><small id="topicRange_minPosts"></small></label>
    <p class="topic-help">게시 7일 이상 글이 이 수보다 적은 주제는 순위에서 빼고 '데이터 부족'으로 보며, 하위·미작성 주제와 함께 탐색 후보가 됩니다.</p>
   </div>
  </div>
  <p class="topic-help">같은 주제는 3일 연속 고르지 않고(2일 연속까지), 최근 30일 글과 제목·핵심 질문이 겹치면 제외하고 다음 후보로 넘어갑니다. 상위 주제를 고르더라도 아직 다루지 않은 질문을 소재로 정합니다.</p>
  <div class="fmt-actions"><span id="topicStatus" role="status" aria-live="polite"></span><button type="button" id="topicRevert" disabled>되돌리기</button><button type="button" class="primary" id="topicSave" disabled>소재 선정 저장</button></div>
  <ul class="fmt-history" id="topicHistory"></ul>
 </div></details>`;
 anchor.insertAdjacentElement('afterend',wrap);

 const status=(text,kind='',sticky=false)=>{const el=$('topicStatus');el.textContent=text;el.className=kind;state.sticky=sticky;};
 const api=async(op,body)=>{
  const response=await fetch('/api/topic-settings?op='+op,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'요청에 실패했습니다.');
  return data;
 };
 const wid=name=>'topic_w_'+state.meta.categories.indexOf(name);
 const read=()=>{
  const categoryWeights={};
  for(const name of state.meta.categories){const raw=$(wid(name)).value.trim();categoryWeights[name]=raw===''?NaN:Number(raw);}
  const num=id=>{const raw=$(id).value.trim();return raw===''?NaN:Number(raw);};
  return {categoryWeights,viewsEnabled:$('topic_viewsEnabled').checked,topRatio:num('topic_topRatio'),minPosts:num('topic_minPosts')};
 };
 const write=v=>{
  for(const name of state.meta.categories)$(wid(name)).value=String(v.categoryWeights[name]);
  $('topic_viewsEnabled').checked=v.viewsEnabled;
  $('topic_topRatio').value=String(v.topRatio);$('topic_minPosts').value=String(v.minPosts);
 };
 const whole=n=>Number.isInteger(n);
 const problems=v=>{
  const out=[];let sum=0,ok=true;
  for(const name of state.meta.categories){const n=v.categoryWeights[name];if(!whole(n)||n<0||n>100){out.push(`${name} 비중은 0~100 사이 정수로 입력해 주세요.`);ok=false;}else sum+=n;}
  if(ok&&sum!==100)out.push(`카테고리 비중의 합은 100이어야 합니다. 지금은 ${sum}입니다.`);
  for(const key of ['topRatio','minPosts']){const {min,max}=state.meta.limits[key];if(!whole(v[key])||v[key]<min||v[key]>max)out.push(`${state.meta.labels[key]}은(는) ${min}~${max} 사이 정수로 입력해 주세요.`);}
  return out;
 };
 const same=(a,b)=>JSON.stringify([state.meta.categories.map(n=>a.categoryWeights[n]),a.viewsEnabled,a.topRatio,a.minPosts])===JSON.stringify([state.meta.categories.map(n=>b.categoryWeights[n]),b.viewsEnabled,b.topRatio,b.minPosts]);
 const describe=v=>`${v.viewsEnabled?`조회수 반영 켬 · 상위 ${v.topRatio}% / 탐색 ${100-v.topRatio}%`:'조회수 반영 끔(기존 방식)'}`;
 const refresh=()=>{
  if(!state.saved)return;
  const v=read(),errs=problems(v),dirty=!same(v,state.saved.values);
  const sum=state.meta.categories.reduce((a,n)=>a+(whole(v.categoryWeights[n])?v.categoryWeights[n]:0),0);
  $('topicSum').textContent=`합계 ${sum}%`;$('topicSum').className='topic-sum'+(sum===100?' ok':' bad');
  $('topicViewsState').textContent=v.viewsEnabled?'켬':'끔';
  for(const id of ['topic_topRatio','topic_minPosts'])$(id).disabled=!v.viewsEnabled;
  $('topicRatioHelp').textContent=whole(v.topRatio)&&v.topRatio>=0&&v.topRatio<=100?`하루 평균 조회수가 높은 주제에서 ${v.topRatio}%, 낮은 주제나 최근 30일 안 쓴 주제에서 ${100-v.topRatio}%를 고릅니다.`:'';
  $('topicSave').disabled=state.busy||!dirty||errs.length>0;
  $('topicRevert').disabled=state.busy||!dirty;
  if(errs.length)status(errs[0],'fmt-error');
  else if(state.sticky)return;
  else if(dirty)status('저장하지 않은 변경이 있어요.');
  else status('');
 };
 const render=data=>{
  state.saved=data;
  write(data.values);
  $('topicSummary').textContent=describe(data.values);
  $('topicVersion').textContent=data.version?`v${data.version}`:'기본값';
  $('topicHistory').innerHTML='';
  for(const h of data.history||[]){
   const li=document.createElement('li');
   const when=h.updatedAt?new Date(h.updatedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
   li.textContent=`v${h.version} · ${when} · ${(h.changed||[]).join(', ')}`;
   $('topicHistory').append(li);
  }
  refresh();
 };
 const build=()=>{
  $('topicWeights').innerHTML=state.meta.categories.map((name,i)=>`<label class="fmt-row"><span>${name}</span><span class="fmt-num"><input type="number" id="topic_w_${i}" inputmode="numeric" min="0" max="100" step="1"><em>%</em></span></label>`).join('');
  for(const key of ['topRatio','minPosts']){
   const {min,max,step}=state.meta.limits[key],el=$('topic_'+key);
   el.min=min;el.max=max;el.step=step;$('topicRange_'+key).textContent=`${min}~${max}`;
  }
 };
 const load=async()=>{
  try{
   status('');
   const data=await api('get');
   state.meta=data;if(!state.loaded){build();state.loaded=true;}
   render(data);
  }catch(e){
   $('topicSummary').textContent='불러오지 못했어요';
   status(e.message,'fmt-error');
  }
 };
 const run=async(task)=>{
  state.busy=true;state.sticky=false;refresh();status('저장하는 중…');
  try{await task();}
  catch(e){if(/먼저 저장/.test(e.message))await load();status(e.message,'fmt-error',true);}
  finally{state.busy=false;refresh();}
 };
 $('topicSave').onclick=()=>run(async()=>{
  const data=await api('save',{values:read(),expectedVersion:state.saved.version});
  render(data);
  if(data.unchanged){status('바뀐 내용이 없어요.','',true);return;}
  const m=data.mirror||{};
  status(m.ok?'저장했어요. 다음 생성부터 적용되고, 이 PC 자동화에도 전달했어요.':`저장했어요. 단, 이 PC 자동화 전달은 못 했어요: ${m.reason||'알 수 없는 이유'}`,m.ok?'fmt-ok':'fmt-warn',true);
 });
 $('topicRevert').onclick=()=>{write(state.saved.values);status('');refresh();};
 wrap.addEventListener('input',e=>{if(e.target.matches('input')){state.sticky=false;refresh();}});
 wrap.addEventListener('change',e=>{if(e.target.matches('input')){state.sticky=false;refresh();}});

 new MutationObserver(()=>{if(!section.hidden)load();}).observe(section,{attributes:true,attributeFilter:['hidden']});
 if(!section.hidden)load();
}
