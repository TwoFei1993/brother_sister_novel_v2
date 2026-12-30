import {chapterPrompt,voiceLines} from './graph/flow/select';
import type {BookRow} from './inspect';
import {causeSchema} from './story/events';
import {z} from 'zod';
import {sourceSchema} from '../llm/source';
export const rebuildSchema=z.union([z.strictObject({stamp:z.string().length(64),chapter:z.number().int().positive(),revision:z.number().int(),source:sourceSchema,model:z.string().trim().min(1).max(200)}),z.strictObject({})]);
export type RebuildPlan={
  revision:number;stamp:string;chapters:number[];starts:number[];sizes:number[];
  valid:number;rebuilt:number;resume:number;invalidated:number;
};
const name=z.string().trim().min(1).max(50).regex(/^[^\r\n]+$/);
const from=z.number().int().positive();
export const policySchema=z.strictObject({
  review:z.string().trim().max(200),memory:z.string().trim().max(200),
  strict:z.boolean(),limit:z.number().int().min(0).max(50),
  factRules:z.array(z.strictObject({
    from,until:from.optional(),forbid:name,replacement:z.string().trim().max(80).regex(/^[^\r\n]*$/).optional(),reason:z.string().trim().min(1).max(180).regex(/^[^\r\n]+$/)
  }).refine(v=>v.until===undefined||v.until>=v.from)).max(40).optional(),
  graphExtract:z.boolean().optional(),
  graphBudget:z.number().int().min(1000).max(2000).optional(),
  style:z.string().max(2000),
  voices:z.array(z.strictObject({
    name:z.string().trim().min(1).max(50),from:z.number().int().positive(),
    tone:z.string().trim().max(100),habit:z.string().trim().max(100),expression:z.string().trim().max(200)
  }).refine(v=>!!(v.tone||v.habit||v.expression))).max(40).optional(),
  aliases:z.array(z.strictObject({name,alias:name,kind:z.enum(['化名','称谓','伪装']),from,until:from.optional()})
    .refine(a=>a.alias!==a.name && (a.until===undefined||a.until>=a.from))).max(120).optional(),
  knowledge:z.array(z.strictObject({name,from,fact:z.string().trim().min(1).max(120).regex(/^[^\r\n]+$/),
    source:z.string().trim().max(50).regex(/^[^\r\n]*$/)}).refine(k=>k.source!==k.name)).max(300).optional(),
  links:z.array(causeSchema).max(40).optional(),
  relations:z.array(z.strictObject({
    from:z.number().int().positive(),actor:z.string().trim().min(1).max(50),
    target:z.string().trim().min(1).max(50),state:z.string().trim().min(1).max(150)
  }).refine(r=>r.actor!==r.target)).max(60).optional(),
  people:z.array(z.strictObject({name:z.string().trim().min(1).max(50),from:z.number().int().positive(),
    state:z.string().max(300),known:z.string().max(300),unknown:z.string().max(300)})).max(40)
});
export type Policy=z.infer<typeof policySchema>;
export const blankPolicy:Policy={review:'',memory:'',strict:false,limit:0,style:'',people:[]};
export function dialogue(p:Policy|undefined,n:number){
  const lines=p?voiceLines(p,n):[];
  return lines.length?['【人物对白】仅在该人物说话时使用，勿混用或强行安排出场。',...lines.map(v=>v.text)].join('\n'):'';
}
export function instructions(p:Policy|undefined,n:number,focus='',rows:readonly BookRow[]=[]){
  if(!p)return '';
  const facts=p.factRules?.filter(f=>f.from<=n&&(!f.until||n<=f.until)).map(f=>'事实约束：'+f.reason+'，禁止出现「'+f.forbid+'」').join('\n');
  return [facts,chapterPrompt(p,n,focus,rows),p.style&&'【作者文风参考，仅模仿节奏与表达，不沿用情节】'+p.style]
    .filter(Boolean).join('\n');
}

/** 仅执行作者明示的字面替换，按原文一次匹配，不递归展开。 */
export function correctFacts(p:Policy|undefined,n:number,text:string){
  const rules=p?.factRules?.filter(r=>r.replacement&&!r.replacement.includes(r.forbid)&&r.from<=n&&(!r.until||n<=r.until)&&text.includes(r.forbid));
  if(!rules?.length)return text;
  const map=new Map(rules.map(r=>[r.forbid,r.replacement!]));
  if(map.size!==rules.length)return text;
  const keys=[...map.keys()].sort((a,b)=>b.length-a.length);
  const matcher=new RegExp(keys.map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gu');
  const next=text.replace(matcher,key=>map.get(key)!);
  return next.length<=text.length*1.4?next:text;
}
