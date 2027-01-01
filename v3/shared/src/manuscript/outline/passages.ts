export type Passage={line:number;quote:string};

const span=1400;
export function excerpt(lines:string[],i:number,pos:number,size:number):Passage{
  const start=Math.max(0,pos-Math.floor((120-size)/2));
  return {line:i+1,quote:lines[i]!.slice(start,start+120)};
}

// 容许在动作和宾语间补列并列对象。仅匹配短名词列表，摘录仍取原始连续文本。
function listedObject(line:string,part:string,from:number){
  if(part.length<8||part.length>96)return;
  const start=line.indexOf(part.slice(0,4),from);
  if(start<0)return;
  for(let cut=4;cut<=Math.min(10,part.length-4);cut++){
    if(!line.startsWith(part.slice(0,cut),start))break;
    const tail=line.indexOf(part.slice(cut),start+cut);
    if(tail<0||tail-start-cut>20)continue;
    const extra=line.slice(start+cut,tail);
    if(/^[\p{Script=Han}]{2,16}(?:以及|和|与|及)(?:相关|有关)?$/u.test(extra)&&!/[不没未无别非否拒除禁]/.test(extra))
      return {pos:start,size:part.length+extra.length};
  }
}

// 分句内部不跨行，不把直接否定、假设或提问当作已经发生。
export function consecutive(parts:string[],lines:string[]){
  if(parts.some(p=>p.length<2||p.length>120))return;
  let active:Passage[]=[];
  let distance=0;
  for(const [i,line] of lines.entries()){
    let from=0;
    while(from<line.length){
      const part=parts[active.length]!;
      const exact=line.indexOf(part,from);
      const list=exact<0&&active.length?listedObject(line,part,from):undefined;
      const pos=list?.pos??exact,size=list?.size??part.length;
      const restart=active.length?line.indexOf(parts[0]!,from):-1;
      if(restart>=0&&(pos<0||restart<pos)){
        active=[];
        from=restart;
        continue;
      }
      if(pos<0)break;
      const left=line.slice(Math.max(0,pos-12),pos).split(/[。！？；]/).at(-1)!;
      const right=line.slice(pos+size).split(/[。；！]/,1)[0]!;
      const guarded=/(?:并不|并非|没有|没见|未见|如果|假如|要是|是否|不曾|否认|不让|阻止|别让|没|未|不)$/.test(left)||/[?？]/.test(right);
      if(!guarded&&(!active.length||distance+pos+size<=span)){
        if(!active.length)distance=-pos;
        active.push(excerpt(lines,i,pos,size));
        if(active.length===parts.length)return active.filter((p,j)=>!j||p.line!==active[j-1]!.line||p.quote!==active[j-1]!.quote);
      }
      from=pos+size;
    }
    distance+=line.length+1;
    if(distance>span)active=[];
  }
}

// 不拼接原文。只展示局部窗口内分属不同分句的线索，不作为匹配或修订依据。
export function clues(parts:string[],lines:string[],filler:ReadonlySet<string>){
  const words=new Map<string,number>();
  parts.forEach((p,index)=>{
    for(const m of p.matchAll(/(?=([\p{L}\d]{2}))/gu)){
      const word=m[1]!;
      if(!filler.has(word)&&!words.has(word))words.set(word,index);
    }
  });
  const recent=new Map<string,{offset:number;index:number;passage:Passage}>();
  let start=0;
  for(const [i,line] of lines.entries()){
    for(const m of line.matchAll(/(?=([\p{L}\d]{2}))/gu)){
      const word=m[1]!,index=words.get(word);
      if(index===undefined)continue;
      const offset=start+m.index;
      const prev=recent.get(word);
      if(prev&&offset-prev.offset<=span)continue;
      recent.set(word,{offset,index,passage:excerpt(lines,i,m.index,2)});
      if(recent.size<4)continue;
      const nearby=[...recent.values()].filter(v=>offset-v.offset<=span).sort((a,b)=>a.offset-b.offset);
      const unique=new Map<number,Passage>();
      const covered=new Set<number>();
      for(const v of nearby){
        if(unique.has(v.passage.line))continue;
        unique.set(v.passage.line,v.passage);
        covered.add(v.index);
      }
      if(unique.size>=4&&covered.size===parts.length)return [...unique.values()].slice(0,8);
    }
    start+=line.length+1;
  }
}
