import type {Policy} from '../policy';
import type {BookRow,Finding} from '../inspect';

type Links=NonNullable<Policy['links']>;
type Point={chapter:number;text:string};
type Step=Links[number]&{path:string;depth:number};
const label=(chapter:number,text:string)=>'第'+chapter+'章「'+text+'」';

// 广度优先，每条不同的边保留一条最短证据路径，避免菱形图指数展开。
export function trace(links:Links,chapter:number,text:string){
  const queue=[{chapter,text,path:label(chapter,text),depth:0}];
  const visited=new Set<string>();
  const steps:Step[]=[];
  for(const node of queue){
    for(const edge of links){
      if(edge.from!==node.chapter||edge.cause!==node.text||edge.due<=edge.from)continue;
      const key=JSON.stringify([edge.from,edge.cause,edge.due,edge.effect,edge.hintId]);
      if(visited.has(key))continue;
      visited.add(key);
      const path=node.path+' → '+label(edge.due,edge.effect);
      const depth=node.depth+1;
      steps.push({...edge,path,depth});
      queue.push({chapter:edge.due,text:edge.effect,path,depth});
    }
  }
  return steps;
}

export function roots(links:Links):Point[]{
  const points=new Map<string,Point>();
  for(const {from,cause} of links)points.set(label(from,cause),{chapter:from,text:cause});
  return [...points.values()].sort((a,b)=>a.chapter-b.chapter);
}

export function broken(links:Links,rows:readonly BookRow[],hints?:{id:string;desc:string}[]):Finding[]{
  const chapters=new Map(rows.map(r=>[r.chapter,r.text]));
  const findings:Finding[]=[];
  for(const root of roots(links)){
    const prior=chapters.get(root.chapter);
    if(prior===undefined||prior.includes(root.text))continue;
    for(const step of trace(links,root.chapter,root.text)){
      if(step.depth===1&&!step.hintId)continue;
      const hint=hints?.find(h=>h.id===step.hintId);
      const line=chapters.get(step.due)?.split('\n').findIndex(l=>l.includes(step.effect));
      findings.push({chapter:step.due,kind:step.hintId?'伏笔可能失效':'因果链断裂',
        line:line!==undefined&&line>=0?line+1:undefined,
        detail:'缺少起点，核对第'+step.depth+'层影响 · '+step.path+
          (step.hintId&&hints?' · 关联伏笔：'+(hint?.desc??'已移除，请重新关联'):'')});
    }
  }
  return findings;
}
