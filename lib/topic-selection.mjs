import {fail} from './core.mjs';

// 소재 선정 설정: 카테고리 비중과 '조회수 반영' 방식. PC 자동화(도구\auto\topic_pick.py)가 이 값을 읽어 오늘의 소재를 고른다.
export const CATEGORIES=['본점 이전','임원 변경','상호 변경','목적 변경','지점 변경'];

export const LIMITS={
 topRatio:{min:0,max:100,step:5},
 minPosts:{min:1,max:5,step:1}
};

export const LABELS={
 categoryWeights:'카테고리 비중',viewsEnabled:'조회수 반영',topRatio:'상위 주제 비율',minPosts:'주제별 최소 글 수'
};

// 기본값: 검색 수요가 큰 본점 이전·임원·상호 변경의 비중을 높게 둔 기존 방침(본점>임원>상호>목적·지점).
export const DEFAULTS={
 categoryWeights:{'본점 이전':30,'임원 변경':25,'상호 변경':25,'목적 변경':10,'지점 변경':10},
 viewsEnabled:true,
 topRatio:70,
 minPosts:2
};

const wholeNumber=value=>{
 const n=typeof value==='number'?value:(typeof value==='string'&&value.trim()!==''?Number(value):NaN);
 return Number.isInteger(n)?n:NaN;
};

export function validateTopicSelection(input,base=DEFAULTS){
 if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'소재 선정 설정이 올바르지 않습니다.');
 const out={...base,categoryWeights:{...base.categoryWeights}};
 for(const [key,value] of Object.entries(input)){
  if(!(key in DEFAULTS))fail(400,`알 수 없는 설정 항목입니다: ${String(key).slice(0,40)}`);
  if(key==='viewsEnabled'){
   if(typeof value!=='boolean')fail(400,'조회수 반영은 켜짐 또는 꺼짐으로 지정해 주세요.');
   out.viewsEnabled=value;continue;
  }
  if(key==='categoryWeights'){
   if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'카테고리 비중이 올바르지 않습니다.');
   const names=Object.keys(value);
   if(names.length!==CATEGORIES.length||CATEGORIES.some(name=>!(name in value)))fail(400,`카테고리 비중은 ${CATEGORIES.join('·')} 다섯 가지를 모두 입력해 주세요.`);
   const weights={};let sum=0;
   for(const name of CATEGORIES){
    const n=wholeNumber(value[name]);
    if(!Number.isFinite(n)||n<0||n>100)fail(400,`${name} 비중은 0~100 사이 정수로 입력해 주세요.`);
    weights[name]=n;sum+=n;
   }
   if(sum!==100)fail(400,`카테고리 비중의 합은 100이어야 합니다. 지금은 ${sum}입니다.`);
   out.categoryWeights=weights;continue;
  }
  const n=wholeNumber(value),{min,max}=LIMITS[key];
  if(!Number.isFinite(n)||n<min||n>max)fail(400,`${LABELS[key]}은(는) ${min}~${max} 사이 정수로 입력해 주세요.`);
  out[key]=n;
 }
 return out;
}

// 저장된 값이 바뀐 항목 이름(이력 표시용).
export function changedKeys(a,b){
 return Object.keys(DEFAULTS).filter(key=>JSON.stringify(a[key])!==JSON.stringify(b[key]));
}
