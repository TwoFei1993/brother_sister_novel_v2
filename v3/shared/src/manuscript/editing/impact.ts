import {roots,trace} from '../graph/chain';
import {facts} from '../continuity/facts';
import {linked,type Conflict} from '../continuity/timeline';
import type {Policy} from '../policy';
type Change={cause?:boolean;depth?:number;path?:string;due?:number;before:string;after:string;old:string;next:string};
type Row={chapter:number;text:string};
export type Impact={chapter:number;line:number;original:string;draft:string;changes:Change[];conflicts?:Conflict[]};

const clauses=(text:string)=>text.split(/[\n\r。！？；，,!?;“”]+/).map(s=>s.trim()).filter(Boolean);

// 用相同的句首、句尾定位改动，避免增删段落后按行号硬配。
function difference(before:string,after:string){
  const a=Array.from(before),b=Array.from(after);
  let left=0,right=0;
  while(left<a.length && a[left]===b[left])left++;
  while(right<Math.min(a.length,b.length)-left && a.at(-1-right)===b.at(-1-right))right++;
  const score=left+right;
  // 东门改西门时保留“门”，不能把后文每个“东”都改掉。
  if(a.length-score===1 && b.length>score){
    if(right)right--;
    else if(left)left--;
  }
  return {score,old:a.slice(left,a.length-right).join(''),next:b.slice(left,b.length-right).join('')};
}

function changes(before:string,after:string){
  const added=[...new Set(clauses(after))].filter(t=>!before.includes(t));
  const removed=[...new Set(clauses(before))].filter(t=>t.length>=2&&!after.includes(t));
  const rules=new Map<string,Change>();
  for(const source of removed){
    let best=0,paired='',ambiguous=false;
    for(const candidate of added){
      if(candidate[0]!==source[0] && candidate.at(-1)!==source.at(-1))continue;
      const {score}=difference(source,candidate);
      if(score>best){best=score;paired=candidate;ambiguous=false}
      else if(score===best)ambiguous=true;
    }
    if(ambiguous||best<2)paired=removed.length===1&&added.length===1?added[0]!:'';
    // 身份变化应按人物时间线判断。把“捕快”全书替换成“大夫”会误改旁人或后来的转职。
    const previous=facts(source).filter(f=>f.type!=='life'||f.value!=='行动');
    const nextFacts=paired?facts(paired):[];
    if(previous.some(a=>nextFacts.some(b=>a.type===b.type)))continue;
    if(source.length>=4||paired)rules.set(source,{before:source,after:paired,old:source,next:paired});
    if(!paired)continue;
    const {old,next}=difference(source,paired);
    if(old.length<2||!next||after.includes(old)||old===source)continue;
    const existing=rules.get(old);
    rules.set(old,{before:source,after:paired,old,next:existing&&existing.next!==next?'':next});
  }
  return [...rules.values()].sort((a,b)=>b.old.length-a.old.length);
}

export function impacts(before:string,after:string,chapter:number,rows:readonly Row[],links:Policy['links']=[],people:Policy['people']=[],policy?:Policy):Impact[]{
  if(!chapter||before===after)return [];
  const rules=changes(before,after);
  for(const root of roots(links)){
    if(root.chapter!==chapter||!before.includes(root.text)||after.includes(root.text))continue;
    for(const {path,depth,due,effect} of trace(links,chapter,root.text)){
      rules.push({before:root.text,after:'',old:effect,next:'',cause:true,path,depth,due});
    }
  }
  const found:Impact[]=[];
  const conflicts=linked(before,after,chapter,rows,people,policy);
  for(const row of rows){
    if(row.chapter<=chapter)continue;
    const relevant=rules.filter(r=>(!r.due||r.due===row.chapter)&&row.text.includes(r.old));
    if(!relevant.length)continue;
    row.text.split('\n').forEach((original,index)=>{
      const hits=relevant.filter(r=>original.includes(r.old));
      if(!hits.length)return;
      const matched=new Set<Change>(hits.filter(h=>h.cause));
      let draft='',start=0;
      // 只在原文中查找，先匹配长句，避免对替换后的文字二次改写。
      while(start<original.length){
        let pos=original.length,chosen:Change|undefined;
        for(const r of hits){
          const i=original.indexOf(r.old,start);
          if(i>=0&&i<pos){chosen=r;pos=i}
        }
        draft+=original.slice(start,pos);
        if(!chosen)break;
        matched.add(chosen);
        draft+=chosen.next||chosen.old;
        start=pos+chosen.old.length;
      }
      found.push({chapter:row.chapter,line:index+1,original,draft,changes:[...matched]});
    });
  }
  const lines=new Map<number,string[]>();
  const needed=new Set(conflicts.map(c=>c.chapter));
  for(const r of rows)if(needed.has(r.chapter))lines.set(r.chapter,r.text.split('\n'));
  const byLine=new Map(found.map(h=>[h.chapter+':'+h.line,h]));
  for(const conflict of conflicts){
    const {chapter:n,line}=conflict;
    const key=n+':'+line;
    let hit=byLine.get(key);
    if(!hit){
      const original=lines.get(n)?.[line-1];
      if(!original)continue;
      hit={chapter:n,line,original,draft:original,changes:[]};
      byLine.set(key,hit);
      found.push(hit);
    }
    (hit.conflicts??=[]).push(conflict);
    // 只在来源章明确更改同一人物身份、后文是单个确定陈述时给出局部文字候选。
    if(conflict.kind==='身份矛盾'&&conflict.prior.chapter===chapter&&conflict.prior.line){
      const prior=facts(conflict.prior.quote).find(f=>f.type==='role');
      const current=facts(conflict.quote).find(f=>f.type==='role');
      if(prior?.type==='role'&&current?.type==='role'&&prior.mode!=='撤销'&&current.mode==='陈述'
        &&prior.name===current.name&&conflict.quote.endsWith(current.value)
        &&hit.draft.split(conflict.quote).length===2){
        hit.draft=hit.draft.replace(conflict.quote,()=>conflict.quote.slice(0,-current.value.length)+prior.value);
      }
    }
  }
  return found.sort((a,b)=>a.chapter-b.chapter||a.line-b.line);
}
