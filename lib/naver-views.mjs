// 네이버 글별 조회수. 네이버는 글별 조회수를 블로그 주인에게만 보여 주므로 서버가 직접 읽을 수 없다.
// 대신 로그인된 PC 의 자동화가 하루 한 번 '통계 > 조회수 순위'의 하루치 값을 읽어 POST /api/naver-views 로 보내고,
// 스튜디오는 날짜별 값을 저장해 누적(합계)·어제·최근 7일을 계산한다. 네이버가 주는 값은 누적이 아니라 그날 하루치다.
export const VIEWS_KEY='studio/naver/views.json';
export const MAX_DAYS_PER_REQUEST=60;
export const MAX_POSTS_PER_DAY=400;
const MAX_VIEWS=10_000_000;
const MIN_DATE='2020-01-01';
const DAY_MS=86_400_000;
const KST_OFFSET_MS=9*3_600_000;

const isDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export const kstDate=(now=Date.now())=>new Date(now+KST_OFFSET_MS).toISOString().slice(0,10);
const addDays=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*DAY_MS).toISOString().slice(0,10);
const bad=message=>Object.assign(new Error(message),{status:400});

export function emptyViews(blogId=''){return {version:1,blogId,updatedAt:null,days:{}};}

// 요청 본문 → [{date, posts:{글번호:조회수}}]. 오늘·미래 날짜는 아직 집계가 끝나지 않았으므로 받지 않는다.
export function parseViewsPayload(body,{now=Date.now()}={}){
 if(!body||typeof body!=='object'||!Array.isArray(body.days)||!body.days.length)throw bad('days 배열이 필요합니다.');
 if(body.days.length>MAX_DAYS_PER_REQUEST)throw bad('한 번에 보낼 수 있는 날짜는 '+MAX_DAYS_PER_REQUEST+'일까지입니다.');
 const today=kstDate(now),seen=new Set(),out=[];
 for(const day of body.days){
  const date=day&&day.date;
  if(!isDate(date)||date<MIN_DATE)throw bad('날짜 형식이 올바르지 않습니다: '+String(date).slice(0,20));
  if(date>=today)throw bad('오늘 이후 날짜는 받을 수 없습니다(어제까지만): '+date);
  if(seen.has(date))throw bad('같은 날짜가 두 번 들어 있습니다: '+date);
  seen.add(date);
  if(!Array.isArray(day.posts)||day.posts.length>MAX_POSTS_PER_DAY)throw bad('글 목록을 확인해 주세요: '+date);
  const posts={};
  for(const item of day.posts){
   const id=String(item&&item.id||'');
   const views=item&&item.views;
   if(!/^\d{6,}$/.test(id))throw bad('글 번호가 올바르지 않습니다.');
   if(!Number.isInteger(views)||views<0||views>MAX_VIEWS)throw bad('조회수가 올바르지 않습니다.');
   posts[id]=(posts[id]||0)+views;
  }
  out.push({date,posts});
 }
 return out;
}

// 같은 날짜는 통째로 바꾼다(같은 값을 다시 보내도 결과가 같다). 이미 저장된 다른 날짜는 그대로 둔다.
export function mergeViews(stored,incoming,{blogId='',now=Date.now()}={}){
 const base=stored&&stored.days?stored:emptyViews(blogId);
 const days={...base.days};
 for(const day of incoming)days[day.date]=day.posts;
 return {version:1,blogId:blogId||base.blogId||'',updatedAt:new Date(now).toISOString(),days};
}

export function viewDates(stored){return Object.keys((stored&&stored.days)||{}).sort();}

// 첫 날짜~마지막 날짜 사이에 빠진 날짜
export function missingDates(stored){
 const dates=viewDates(stored);
 if(dates.length<2)return [];
 const have=new Set(dates),out=[];
 for(let date=dates[0],i=0;date<dates.at(-1)&&i<4000;date=addDays(date,1),i++)if(!have.has(date))out.push(date);
 return out;
}

// 글 번호 → {total,last,last7} 와 요약 정보. 저장된 값이 없으면 null.
export function summarizeViews(stored){
 const dates=viewDates(stored);
 if(!dates.length)return null;
 const lastDate=dates.at(-1),weekStart=addDays(lastDate,-6);
 const posts=new Map();
 for(const date of dates){
  for(const [id,views] of Object.entries(stored.days[date]||{})){
   const row=posts.get(id)||{total:0,last:0,last7:0};
   row.total+=views;
   if(date===lastDate)row.last+=views;
   if(date>=weekStart)row.last7+=views;
   posts.set(id,row);
  }
 }
 return {posts,meta:{firstDate:dates[0],lastDate,days:dates.length,missingDays:missingDates(stored).length,updatedAt:stored.updatedAt||null}};
}

// 글 목록에 views 를 붙인다. 순위에 한 번도 안 나온 글은 그 기간 조회가 0건이라는 뜻이므로 0 으로 채우고,
// 마지막 집계일 이후에 발행된 글(오늘 올린 글)은 아직 값이 없어 null 로 둔다.
export function applyViews(posts,stored){
 const summary=summarizeViews(stored);
 if(!summary)return {posts,views:null};
 const {meta}=summary;
 const withViews=posts.map(post=>{
  const found=summary.posts.get(post.id);
  if(found)return {...post,views:found};
  const published=post.publishedAt?kstDate(Date.parse(post.publishedAt)):null;
  if(published&&published<=meta.lastDate)return {...post,views:{total:0,last:0,last7:0}};
  return {...post,views:null};
 });
 return {posts:withViews,views:meta};
}
