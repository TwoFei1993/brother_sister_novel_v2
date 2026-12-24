import type {BookRow} from '../inspect';
import type {Policy} from '../policy';

type Alias=NonNullable<Policy['aliases']>[number];
type Suggestion=Alias & {line:number;quote:string};
const statement=/^([\u4e00-\u9fff]{2,4}?)(化名为?|人称|假扮成?|伪装成|的?真名是)[“「]?([\u4e00-\u9fff]{2,8})[”」]?$/;

// 只提出可回看原句的候选，作者采纳前不更改身份或认知。
export function suggest(rows:BookRow[]){
  const found=new Map<string,Suggestion>();
  for(const {chapter,text} of [...rows].sort((a,b)=>a.chapter-b.chapter)){
    text.split('\n').forEach((line,i)=>{
      for(const part of line.split(/[，。！？；]/)){
        const quote=part.trim();
        const match=statement.exec(quote);
        if(!match)continue;
        const [,left,verb,right]=match;
        if(!left||!right||!verb||left===right||/(?:没|未|不|没有|并非)$/.test(left))continue;
        const [name,alias]=verb.endsWith('真名是')?[right,left] as const:[left,right] as const;
        const kind=verb==='人称'?'称谓':/假扮|伪装/.test(verb)?'伪装':'化名';
        const key=[name,alias,kind].join('/');
        if(!found.has(key))found.set(key,{name,alias,kind,from:chapter,line:i+1,quote});
      }
    });
  }
  return [...found.values()];
}
