interface Row { chapter?: {index:number}|null; content:string }
export const clean=(s:string)=>s.replace(/^\s*(?:#+|第[零〇一二三四五六七八九十百千万两\d]+章(?=[ \t：:、\r\n]))[^\n]*\n/,'').replace(/\s/g,'');
const grams=(s:string)=>new Set(Array.from(s.matchAll(/(?=(.{3}))/g),m=>m[1]!));
function overlap(a:Set<string>,b:Set<string>){
  let hits=0;
  for(const word of a) if(b.has(word)) hits++;
  return hits/Math.max(1,a.size,b.size);
}
/** 跨章复制常包含许多短对白。去掉换行，按重叠窗口定位连续照搬的长片段。 */
export function reusedPassage(text:string,index:number,rows:Row[]){
  const body=clean(text);
  if(body.length<160)return;
  // 每个连续 160 字的片段至少含一个按 80 字对齐的完整锚点。
  for(const row of rows){
    if(!row.chapter||row.chapter.index>=index)continue;
    const previous=clean(row.content);
    if(previous.length<160)continue;
    for(let pos=0;pos+80<=body.length;pos+=80){
      const anchor=body.slice(pos,pos+80);
      if(!previous.includes(anchor))continue;
      for(let start=Math.max(0,pos-79);start<=Math.min(pos,body.length-160);start++){
        const part=body.slice(start,start+160);
        if(/[。！？!?].*[。！？!?]/.test(part)&&new Set(part).size>=16&&previous.includes(part))return row.chapter.index;
      }
    }
  }
}
/** 全书扫描按历史章的 80 字锚点筛选候选，命中后仍用同一条 160 字规则确认。 */
export function passageIndex(){
  const anchors=new Map<string,Set<Row>>();
  return (body:string,index:number,check:boolean)=>{
    if(body.length<160)return;
    const candidates=new Set<Row>();
    if(check){
      for(let i=0;i+80<=body.length;i++){
        const hits=anchors.get(body.slice(i,i+80));
        if(hits)for(const row of hits)candidates.add(row);
      }
    }
    const row={chapter:{index},content:body};
    for(let i=0;i+80<=body.length;i+=80){
      const key=body.slice(i,i+80);
      const hits=anchors.get(key)??new Set<Row>();
      hits.add(row);
      anchors.set(key,hits);
    }
    if(candidates.size)return reusedPassage(body,index,[...candidates].sort((a,b)=>a.chapter!.index-b.chapter!.index));
  };
}

export function diagnose(text:string,index:number,rows:Row[]){
  const earlier=rows.filter(m=>m.chapter && m.chapter.index<index).sort((a,b)=>a.chapter!.index-b.chapter!.index);
  const body=clean(text);
  const duplicate=body.length>=40 ? earlier.find(m=>clean(m.content)===body)?.chapter?.index : undefined;
  const lines:number[]=[];
  const known=new Set<string>();
  const recent:Set<string>[]=[];
  const inspect=(line:string,i:number)=>{
    const p=line.trim();
    if(p.length<40) return;
    const fingerprint=grams(p.slice(0,500));
    if(i>=0 && (known.has(p) || (p.length<=500 && fingerprint.size>=20 &&
      recent.some(prev=>overlap(prev,fingerprint)>=0.8)))) lines.push(i);
    known.add(p);
    if(p.length<=500) recent.push(fingerprint);
    if(recent.length>80) recent.shift();
  };
  for(const m of earlier.slice(-2)) for(const p of m.content.split('\n')) inspect(p,-1);
  text.split('\n').forEach(inspect);
  return {duplicate,lines};
}
export function cue(due:number|undefined,index:number){
  if(!due) return '';
  return index<due?'第'+due+'章计划回收，勿提前揭晓':index===due?'本章计划回收':'已逾期'+(index-due)+'章，核对后再回收';
}
function relevance(text:string,query:string){
  const pairs=new Set(Array.from(text.matchAll(/(?=([\p{L}\d]{2}))/gu),m=>m[1]!));
  let score=0;
  for(const pair of pairs) if(query.includes(pair)) score++;
  return score;
}
/** 从当前版本直接重算。旧书无需回填，换稿后不复用旧正文。 */
export function recall(rows:Row[],index:number,query:string){
  const past=rows.filter(m=>m.chapter && m.chapter.index<index).sort((a,b)=>a.chapter!.index-b.chapter!.index);
  const ranked=past.map((m,i)=>{
    const end=m.content.trim().slice(-160);
    const score=relevance(end,query);
    return {index:m.chapter!.index,end,score:i>=past.length-2?Infinity:score};
  });
  return ranked.filter(r=>r.score>0).sort((a,b)=>b.score-a.score || b.index-a.index).slice(0,5)
    .sort((a,b)=>a.index-b.index).map(r=>'第'+r.index+'章末：'+r.end).join('\n');
}
interface World {content?:string|null; constant?:boolean|null; key?:string[]|null; order?:number|null}
export function rankWorld<T extends World>(rows:T[],query:string,budget:number){
  const seen=new Set<string>();
  const picked=new Set<T>();
  const ranked=rows.map(row=>({row,score:relevance((row.key??[]).join(' ')+(row.content??'').slice(0,300),query)}));
  ranked.sort((a,b)=>Number(!!b.row.constant)-Number(!!a.row.constant) ||
    b.score-a.score || (b.row.order??100)-(a.row.order??100));
  for(const {row} of ranked){
    const text=row.content?.trim();
    const size=row.content?.length??0;
    if(!text || seen.has(text) || (!row.constant && size>budget)) continue;
    seen.add(text);
    budget-=size;
    picked.add(row);
  }
  return rows.filter(r=>picked.has(r));
}

function dates(text:string){
  const result:number[]=[];
  for(const m of text.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日/g)){
    const y=Number(m[1]),month=Number(m[2]),day=Number(m[3]);
    const d=new Date(Date.UTC(y,month-1,day));
    if(d.getUTCFullYear()===y && d.getUTCMonth()===month-1 && d.getUTCDate()===day)
      result.push(y*10000+month*100+day);
  }
  return result;
}
export function chronology(text:string,index:number,rows:Row[]){
  const previous=rows.find(m=>m.chapter?.index===index-1);
  if(!previous) return '';
  const start=text.search(/\d{4}年\d{1,2}月\d{1,2}日/);
  if(start<0 || /回忆|闪回|倒叙|往事|年前|曾经/.test(text.slice(Math.max(0,start-80),start))) return '';
  const last=dates(previous.content).at(-1);
  const first=dates(text)[0];
  return first && last && first<last?'日期可能倒退（'+last+' → '+first+'），请核对倒叙或时间线':'';
}
/** 时刻可能藏在早期正文中部。仅作为复核引文，不把类似时间直接判为矛盾。 */
// 简短的报时回答往往与事件分居两段。保留问答原文，不把约定时间认作实际发生时间。
function schedulePair(question:string,answer:string,query:string){
  if(!/(?:几点|何时|什么时候)[^。！？\n]{0,12}[？?]/.test(question))return false;
  if(!/^[“「"]?(?:早上|中午|下午|晚上|今晚|明天)?[零〇一二两三四五六七八九十\d]{1,3}(?:点|时|[:：]\d{2})/.test(answer.trim()))return false;
  return [/开演|开场|下一场|加演/,/发车|开车时间/,/开船|启航/,/起飞|登机/,/开会|会议开始/]
    .some(event=>event.test(question)&&event.test(query));
}

export function timeEvidence(text:string,index:number,rows:Row[]){
  const clock=/(?:[零〇一二两三四五六七八九十百\d]+(?:点|时|分|秒)|\d{1,2}[:：]\d{2}|[昨今明](?:晚|早|夜|天|日))/;
  const query=text.split('\n').filter(line=>clock.test(line)).join('\n');
  if(!query)return [];
  const keys=grams(query);
  // 同一章可能另有相似度更高的钟点。为明确转述单独保留一条有文字重合的证据。
  const recalled=query.split('\n').filter(s=>/昨(?:晚|天|夜).{0,8}(?:说|答应|提过|约好)/.test(s)).join('\n');
  const phrases=grams(recalled.replace(/[^\p{L}\p{N}]/gu,' '));
  let recallScore=0,recallQuote='';
  const hits:{score:number;quote:string}[]=[];
  for(const row of rows){
    if(!row.chapter||row.chapter.index>=index)continue;
    const n=row.chapter.index;
    let best=0,quote='';
    const lines=row.content.split('\n');
    let schedule='';
    lines.forEach((line,i)=>{
      const pos=line.search(clock);
      if(pos<0)return;
      let last=i-1;
      while(last>=0&&i-last<=3&&!lines[last]!.trim())last--;
      if(last>=0&&i-last<=3&&line.length<=100&&schedulePair(lines[last]!.slice(-100),line,query)){
        schedule='第'+n+'章第'+(last+1)+'行：'+lines[last]!.slice(-100)+'\n'+line;
      }
      const excerpt=line.slice(Math.max(0,pos-70),pos+120);
      let score=0;
      let similarity=0;
      for(const key of grams(excerpt)){
        if(keys.has(key))score++;
        if(phrases.has(key)&&/^[\p{L}\p{N}]{3}$/u.test(key))similarity++;
      }
      if(similarity>recallScore){
        recallScore=similarity;
        recallQuote='第'+n+'章第'+(i+1)+'行：'+excerpt;
      }
      if(score>best){best=score;quote='第'+n+'章第'+(i+1)+'行：'+excerpt}
    });
    if(schedule)hits.push({score:Math.max(2,best),quote:schedule});
    if(best&&(!schedule||!schedule.includes(quote.slice(quote.indexOf('：')+1))))hits.push({score:best,quote});
  }
  const sorted=hits.sort((a,b)=>b.score-a.score).map(h=>h.quote);
  if(recallQuote&&!sorted.slice(0,8).includes(recallQuote))sorted.unshift(recallQuote);
  return sorted.slice(0,8);
}
