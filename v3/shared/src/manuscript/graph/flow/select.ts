import {countTokensApprox} from '../../../engine/budget/tokenize';
import type {Policy} from '../../policy';
import type {BookRow} from '../../inspect';
import {activeRelations} from '../../story/relations';
import {ancestors} from './ancestors';
import {linkPrompt} from '../../story/events';
import {active,canonical,ledger} from '../mind';

export const defaultBudget=1500;

export function personStateLine(person:Pick<Policy['people'][number],'name'|'from'|'state'>){
  return person.name+'（第'+person.from+'章起）状态：'+person.state;
}
type Candidate={text:string;priority:number;from:number;soft:boolean};
const hardTitle='【事实约束】遵守身份、知情范围和因果。身份对应仅供作者参考，不能推定旁人知情。';
const softTitle='【写作参考】按场景自然取舍，不强求出场、复述或套用示例。';

function fit(items:Candidate[],budget:number){
  const hard:string[]=[],soft:string[]=[];
  const seen=new Set<string>();
  let skipped=0,remaining=budget;
  for(const item of items.sort((a,b)=>b.priority-a.priority||b.from-a.from)){
    if(!item.text||seen.has(item.text))continue;
    seen.add(item.text);
    const group=item.soft?soft:hard;
    const title=item.soft?softTitle:hardTitle;
    const cost=countTokensApprox(item.text)+(group.length?0:countTokensApprox(title));
    if(cost>remaining){skipped++;continue}
    if(!group.length)group.push(title);
    group.push(item.text);
    remaining-=cost;
  }
  const text=[...hard,...soft].join('\n');
  return {text,tokens:countTokensApprox(text),budget,skipped};
}

function latest<T extends {from:number;name:string}>(p:Policy,rows:T[],n:number){
  const result=new Map<string,T>();
  for(const v of rows){
    if(v.from>n)continue;
    const name=canonical(p,v.name,v.from);
    if(name&&(result.get(name)?.from??0)<=v.from)result.set(name,{...v,name});
  }
  return [...result.values()];
}

export function voiceLines(p:Policy,n:number){
  return latest(p,p.voices??[],n).map(v=>({...v,text:v.name+'：'+[
    v.tone&&'语气 '+v.tone,v.habit&&'口头习惯 '+v.habit,v.expression&&'表达特点 '+v.expression
  ].filter(Boolean).join('，')}));
}

// 章纲与作者指令优先。未命中任何人物时，才读取最近一章末尾，不读取未来稿。
export function selection(p:Policy,n:number,focus:string,rows:readonly BookRow[]){
  const budget=p.graphBudget??defaultBudget;
  const items:Candidate[]=[];
  const add=(text:string,priority:number,from=n,soft=false)=>items.push({text,priority,from,soft});
  const links=p.links??[];
  const relevant=links.filter(l=>l.from===n||l.due===n);
  if(relevant.length){
    const needed=ancestors(links,n);
    const context=rows.filter(r=>needed.has(r.chapter));
    for(const line of linkPrompt(links,n,context).split('\n'))add(line,100);
    focus+=' '+relevant.map(l=>l.from===n?l.cause:l.effect).join(' ');
  }
  const aliases=active(p,n).filter(a=>canonical(p,a.alias,n)===a.name);
  const {known,entries}=ledger(p,n);
  const people=latest(p,p.people,n);
  const voices=voiceLines(p,n);
  const relations=activeRelations((p.relations??[]).flatMap(r=>{
    if(r.from>n)return [];
    const actor=canonical(p,r.actor,r.from),target=canonical(p,r.target,r.from);
    return actor&&target&&actor!==target?[{...r,actor,target}]:[];
  }),n);
  const names=new Set([...people,...voices,...aliases,...entries].map(v=>v.name));
  for(const r of relations){names.add(r.actor);names.add(r.target)}
  const matched=new Set<string>();
  function findNames(text:string){
    for(const name of names)if(name&&text.includes(name))matched.add(name);
    for(const a of aliases)if(a.alias&&text.includes(a.alias))matched.add(a.name);
    for(const k of entries)if(k.fact&&text.includes(k.fact))matched.add(k.name);
  }
  findNames(focus);
  if(!matched.size&&names.size){
    let last:BookRow|undefined;
    for(const row of rows)if(row.chapter<n&&(!last||last.chapter<row.chapter))last=row;
    if(last)findNames(last.text.slice(-800));
  }
  if(!matched.size){
    const recent=[...people,...entries,...aliases,...voices,
      ...relations.map(r=>({name:r.actor,from:r.from}))].sort((a,b)=>b.from-a.from);
    for(const r of recent){
      matched.add(r.name);
      if(matched.size===4)break;
    }
  }
  const wanted=(name:string)=>matched.has(name);
  for(const a of aliases)if(wanted(a.name))
    add(a.name+'的'+a.kind+'：'+a.alias,focus.includes(a.alias)?95:78,a.from);
  for(const v of people){
    if(!wanted(v.name))continue;
    const facts=known.get(v.name);
    const unknown=v.unknown.split(/[、，,;；\n。]/).filter(t=>!facts?.has(t.trim())).join('；');
    const who=v.name+'（第'+v.from+'章起）';
    if(unknown)add(who+'禁止提前知晓：'+unknown,93,v.from);
    if(v.state)add(personStateLine(v),82,v.from);
    if(v.known)add(who+'已知：'+v.known,72,v.from);
  }
  for(const k of entries)if(wanted(k.name)||matched.has(k.source)||k.from===n)
    add(k.line,focus.includes(k.fact)?94:k.from===n?90:60,k.from);
  for(const r of relations)if(wanted(r.actor)||wanted(r.target))
    add('第'+r.from+'章起，'+r.actor+'对'+r.target+'的态度：'+r.state+'。不得推断反向关系。',35,r.from,true);
  for(const v of voices)if(wanted(v.name))add(v.text,30,v.from,true);
  return fit(items,budget);
}

export function chapterPrompt(p:Policy,n:number,focus:string,rows:readonly BookRow[]){
  return selection(p,n,focus,rows).text;
}
