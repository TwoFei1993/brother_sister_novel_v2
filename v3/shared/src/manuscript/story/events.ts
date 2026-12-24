import {broken} from '../graph/chain';
import {z} from 'zod';
import type {BookRow,Finding} from '../inspect';
const chapter=z.number().int().positive();
const phrase=z.string().trim().min(2).max(80).regex(/^[^\r\n]+$/);
export const causeSchema=z.strictObject({from:chapter,cause:phrase,due:chapter,effect:phrase,hintId:z.string().min(1).max(200).optional()})
  .refine(r=>r.due>r.from&&r.cause!==r.effect);
type Cause=z.infer<typeof causeSchema>;
function lineOf(row:BookRow|undefined,phrase:string){
  return row?row.text.split('\n').findIndex(line=>line.includes(phrase))+1:0;
}
export function linkPrompt(links:Cause[]|undefined,n:number,rows:BookRow[]){
  const warnings=broken(links??[],rows).filter(a=>a.chapter===n);
  const regular=(links??[]).flatMap(r=>{
    if(n===r.from)return ['本章铺垫，请自然写入「'+r.cause+'」。'];
    if(n!==r.due)return [];
    const line=lineOf(rows.find(row=>row.chapter===r.from),r.cause);
    return [line?'第'+r.from+'章第'+line+'行出现「'+r.cause+'」，本章承接并写入「'+r.effect+'」。':
      '第'+r.from+'章未找到「'+r.cause+'」，不得假定已发生。本章先补足前因，再写「'+r.effect+'」。'];
  }).join('\n');
  return [regular,...warnings.map(w=>w.detail+'。先补足上游依据，不可直接兑现。')].filter(Boolean).join('\n');
}

export function checkLinks(links:Cause[]|undefined,rows:BookRow[],hints?:{id:string;desc:string}[]):Finding[]{
  const hits:Finding[]=[];
  const chapters=new Map(rows.map(r=>[r.chapter,r]));
  for(const {from,cause,due,effect} of links??[]){
    const prior=chapters.get(from);
    const absent=prior&&!lineOf(prior,cause);
    if(absent)hits.push({chapter:from,kind:'剧情因果',detail:'未找到铺垫「'+cause+'」'});
    for(const row of rows){
      if(row.chapter>=due)continue;
      const line=lineOf(row,effect);
      if(line)hits.push({chapter:row.chapter,line,kind:'剧情因果',detail:'「'+effect+'」早于计划的第'+due+'章出现'});
    }
    const after=chapters.get(due);
    if(!after)continue;
    const line=lineOf(after,effect);
    if(!line)hits.push({chapter:due,kind:'剧情因果',detail:'未找到计划结果「'+effect+'」'});
    else if(absent)hits.push({chapter:due,line,kind:'剧情因果',detail:'「'+effect+'」缺少第'+from+'章铺垫「'+cause+'」'});
  }
  return [...hits,...broken(links??[],rows,hints)];
}
