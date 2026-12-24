import type {RebuildPlan} from './policy';

export function selectBatch(plan:Pick<RebuildPlan,'chapters'|'starts'|'sizes'>|undefined,start:number,limit:number){
  const empty={todo:[] as number[],remaining:0,chars:0};
  if(!plan||!plan.chapters.includes(start)||!Number.isSafeInteger(limit)||limit<0)return empty;
  const actual=plan.starts.filter(n=>n<=start).at(-1);
  if(actual===undefined)return empty;
  const offset=plan.chapters.indexOf(actual);
  const count=plan.chapters.length-offset;
  const size=limit?Math.min(count,limit):count;
  const todo=plan.chapters.slice(offset,offset+size);
  const chars=plan.sizes.slice(offset,offset+size).reduce((sum,n)=>sum+n,0);
  return {todo,remaining:count-size,chars};
}