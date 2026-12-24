import type {Foreshadow} from '../../engine/prompt/novel/memory-extract';
import {hashId} from '../../engine/prompt/novel/memory-extract';
import {policySchema,type Policy} from '../policy';
import {ledger,canonical} from '../graph/mind';
import type {Verified} from './schema';

export function applySuggestion(policy:Policy,hints:Foreshadow[],item:Verified){
  const from=item.chapter;
  const next={...policy};
  switch(item.kind){
    case 'alias':{
      const {name,alias,role}=item;
      const list=policy.aliases??[];
      if(list.some(a=>a.name===name&&a.alias===alias&&a.from<=from&&(a.until??Infinity)>=from))break;
      if(list.some(a=>(a.until??Infinity)>=from&&
        ((a.alias===alias&&a.name!==name)||a.name===alias||a.alias===name)))
        throw Error('别名与已有身份冲突，请先在图谱中核对生效区间');
      next.aliases=[...list,{name,alias,kind:role,from}];
      break;
    }
    case 'knowledge':{
      const {name,fact,source}=item;
      const list=policy.knowledge??[];
      const who=canonical(policy,name,from);
      if(!who)throw Error('获知人物有歧义，请先核对身份');
      if(list.some(k=>k.from===from&&k.fact===fact&&k.source===source&&k.name===name))break;
      next.knowledge=[...list,{name,fact,source,from}];
      const sender=canonical(policy,source,from);
      // 新记录排在本章末尾，个人亲历只能补充本人，不能为其他告知人补证。
      if(source&&(!sender||sender===who||!ledger(next,from).known.get(sender)?.has(fact)))
        throw Error('告知人尚无有效来源或身份有歧义，请先确认上游记录');
      break;
    }
    case 'cause':{
      const {cause,due,effect}=item;
      const list=policy.links??[];
      if(!list.some(l=>l.from===from&&l.cause===cause&&l.due===due&&l.effect===effect))
        next.links=[...list,{from,cause,due,effect}];
      break;
    }
    case 'hint':{
      const desc=item.desc.trim();
      if(hints.some(h=>h.desc.trim()===desc&&(!h.resolved||h.plantedAt===from)))break;
      const base='manual-graph-'+hashId(from+'-'+desc);
      let id=base;
      for(let i=1;hints.some(h=>h.id===id);i++)id=base+'-'+i;
      return {policy,hints:[...hints,{id,desc,plantedAt:from}]};
    }
  }
  const checked=policySchema.safeParse(next);
  if(!checked.success)throw Error('条目不符合图谱规则或数量已达上限，请先整理已有记录');
  return {policy:checked.data,hints};
}
