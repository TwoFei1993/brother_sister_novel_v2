import type {BookRow} from '../inspect';
import type {Policy} from '../policy';
import {canonical} from '../graph/mind';
import {clauses,facts,type Fact} from './facts';

type Located={fact:Fact;line:number;quote:string};
const cache=new WeakMap<BookRow,{text:string;events:Located[]}>();

// 缓存原文解析结果，不缓存受策略、别名和章号影响的判定。
export function eventsOf(row:BookRow){
  const text=row.text;
  const hit=cache.get(row);
  if(hit?.text===text)return hit.events;
  const events:Located[]=[];
  text.split('\n').forEach((line,i)=>{
    for(const quote of clauses(line)){
      for(const fact of facts(quote))events.push({fact,line:i+1,quote});
    }
  });
  cache.set(row,{text,events});
  return events;
}

export function affected(before:BookRow,after:BookRow,p?:Policy){
  function key(f:Fact,chapter:number){
    if(f.type==='item')return '物品/'+f.item;
    // 告知同时影响说者和听者，秘密按整类回放。
    if(f.type==='secret')return '认知';
    const who=p?canonical(p,f.name,chapter):f.name;
    return f.type+'/'+who;
  }
  function group(row:BookRow){
    const entries=new Map<string,Fact[]>();
    for(const {fact} of eventsOf(row)){
      const k=key(fact,row.chapter);
      const list=entries.get(k)??[];
      list.push(fact);
      entries.set(k,list);
    }
    return entries;
  }
  const a=group(before),b=group(after);
  const changed=new Set([...a.keys(),...b.keys()]);
  for(const k of changed)if(JSON.stringify(a.get(k))===JSON.stringify(b.get(k)))changed.delete(k);
  if(!changed.size)return;
  return (row:BookRow)=>eventsOf(row).filter(e=>changed.has(key(e.fact,row.chapter)));
}
