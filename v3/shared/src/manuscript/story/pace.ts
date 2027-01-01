import type {BookRow} from '../inspect';

import {opening} from './openings';
export const paceKinds=['连续水文','冲突重复','推进缓慢','开篇雷同','短问答密集'] as const;
type Kind=typeof paceKinds[number];
type Alert={chapter:number;kind:Kind;detail:string;line?:number};
type Sentence={text:string;line:number};
const conflict=/争吵|争执|争抢|吵得|吵架|争辩|冲突|对峙|围攻|追杀|厮杀|搏斗|交锋|打斗|大打出手|决斗|威胁|质问|反目|指责|破口大骂/;
const progress=/决定|发现|证实|答应|拒绝|交给|杀死|遇见|得知|逃走|离开|抵达|赶到|出发|赶回|拿出|接过|揭开|打开|取出|收下|付了|明白|认出|打算|推开|喊道|说道|终于|原来|突然|闯入|计划|敲门/;
const scene=/[雨云月日光夜风雪雾山水树花叶草星霜灰天影烟灯墙桥院街巷瓦色静暗冷晨暮]/;
function sentences(text:string){
  return text.split('\n').flatMap((line,i)=>line.split(/[。！？!?；]+/).map(t=>({
    line:i+1,text:t.replace(/[\s\p{P}]/gu,'')
  })).filter(r=>r.text.length));
}

function repeated(parts:Sentence[]){
  const counts=new Map<string,number>();
  for(const s of parts){
    if(s.text.length<12)continue;
    const count=(counts.get(s.text)??0)+1;
    if(count>=4)return s;
    counts.set(s.text,count);
  }
}
function staticScene(text:string,parts:Sentence[]){
  if(text.replace(/\s/g,'').length<120||conflict.test(text)||progress.test(text)||/[“「『"]/.test(text))return false;
  return parts.length>=3 && parts.filter(p=>scene.test(p.text)).length>=parts.length*0.6;
}

function pairs(s:string){
  const out=new Set<string>();
  for(let i=1;i<s.length;i++)out.add(s.slice(i-1,i+1));
  return out;
}
function similar(a:Set<string>,b:Set<string>){
  if(Math.min(a.size,b.size)<Math.max(a.size,b.size)*0.65)return false;
  let shared=0;
  for(const pair of a)if(b.has(pair))shared++;
  return 2*shared>=0.78*(a.size+b.size);
}

function shortExchanges(text:string){
  const lines=text.split('\n');
  let paragraphs=0,short=0,pairs=0,question=false,first=0;
  for(const [index,raw] of lines.entries()){
    const line=raw.trim();
    if(!line)continue;
    paragraphs++;
    const brief=/^(?:“[^“”]{1,10}”|「[^「」]{1,10}」)$/.test(line);
    if(brief){
      short++;
      if(question){pairs++;first ||= index;}
    }
    question=brief&&/[?？][”」]$/.test(line);
  }
  if(short>=50&&short*3>=paragraphs&&pairs>=10)return {short,pairs,first};
}

export function pace(rows:readonly BookRow[]):Alert[]{
  const found:Alert[]=[];
  const runs=new Map<Kind,{start:number;last:number;alert?:Alert}>();
  let recent:{chapter:number;grams:Set<string>}[]=[];
  let previousOpening:string|undefined;
  function track(kind:Kind,chapter:number,s:Sentence|undefined,min:number,tip:string){
    if(!s)return;
    let run=runs.get(kind);
    if(!run||run.last+1!==chapter){
      run={start:chapter,last:chapter};
      runs.set(kind,run);
    }
    run.last=chapter;
    if(chapter-run.start+1<min)return;
    if(!run.alert){
      run.alert={kind,chapter,detail:''};
      found.push(run.alert);
    }
    run.alert.chapter=chapter;
    run.alert.line=s.line;
    run.alert.detail='第'+run.start+'至'+chapter+'章，'+tip+'。例如「'+s.text.slice(0,28)+'」';
  }
  for(const {chapter,text} of [...rows].sort((a,b)=>a.chapter-b.chapter)){
    const first=opening(text);
    if(first?.text!==previousOpening)runs.delete('开篇雷同');
    track('开篇雷同',chapter,first,3,'连续使用相同起笔，若非有意呼应，可从人物行动切入');
    previousOpening=first?.text;
    const exchange=shortExchanges(text);
    if(exchange)found.push({kind:'短问答密集',chapter,line:exchange.first,
      detail:'本章有'+exchange.short+'段短对白，其中'+exchange.pairs+'处短问后紧跟短对白。可合并反复追问，保留改变局面的对话。'});
    const parts=sentences(text);
    const water=repeated(parts);
    track('连续水文',chapter,water,2,'各章有长句重复至少四次，建议合并重复描述');
    track('推进缓慢',chapter,!water&&staticScene(text,parts)?parts[0]:undefined,3,'环境描写较多，试着加入人物抉择或新线索');
    recent=recent.filter(r=>chapter-r.chapter<5);
    const current=parts.filter(s=>s.text.length>=10&&conflict.test(s.text))
      .map(s=>({...s,chapter,grams:pairs(s.text)}));
    for(const s of current){
      const old=recent.find(r=>r.chapter<chapter&&similar(r.grams,s.grams));
      if(!old)continue;
      found.push({chapter,kind:'冲突重复',line:s.line,
        detail:'与第'+old.chapter+'章冲突相似「'+s.text.slice(0,32)+'」，可改变动机、代价或结果'});
      break;
    }
    recent.push(...current);
  }
  return found;
}
