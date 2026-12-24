interface Row { chapter?: {index:number}|null; content:string }
const clean=(s:string)=>s.replace(/^\s*(?:#+|第[零〇一二三四五六七八九十百千万两\d]+章(?=[ \t：:、\r\n]))[^\n]*\n/,'').replace(/\s/g,'');
const grams=(s:string)=>new Set(Array.from(s.matchAll(/(?=(.{3}))/g),m=>m[1]!));
function overlap(a:Set<string>,b:Set<string>){
  let hits=0;
  for(const word of a) if(b.has(word)) hits++;
  return hits/Math.max(1,a.size,b.size);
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
