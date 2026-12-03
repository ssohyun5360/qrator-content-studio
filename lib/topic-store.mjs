import {read,write} from './storage.mjs';
import {DEFAULTS,validateTopicSelection,changedKeys} from './topic-selection.mjs';
import {fail} from './core.mjs';

const KEY='studio/settings/topic-selection.json';
const HISTORY_MAX=20;

export async function loadTopicSelection(){
 const found=await read(KEY);
 if(!found)return {version:0,values:{...DEFAULTS,categoryWeights:{...DEFAULTS.categoryWeights}},updatedAt:null,history:[],etag:null};
 let values;
 try{values=validateTopicSelection(found.value.values);}catch{values={...DEFAULTS,categoryWeights:{...DEFAULTS.categoryWeights}};}
 return {version:Number(found.value.version)||0,values,updatedAt:found.value.updatedAt||null,history:Array.isArray(found.value.history)?found.value.history:[],etag:found.etag};
}

export async function saveTopicSelection({values,expectedVersion},now=new Date().toISOString()){
 const current=await loadTopicSelection();
 if(Number(expectedVersion)!==current.version)fail(409,'다른 사람이 먼저 저장했습니다. 화면을 새로고침한 뒤 다시 바꿔 주세요.');
 const clean=validateTopicSelection(values,current.values);
 const changed=changedKeys(clean,current.values);
 if(!changed.length)return {...current,unchanged:true};
 const next={
  version:current.version+1,values:clean,updatedAt:now,
  history:[...current.history,{version:current.version+1,updatedAt:now,changed}].slice(-HISTORY_MAX)
 };
 await write(KEY,next,current.etag||undefined);
 return {...next,etag:null,unchanged:false};
}
