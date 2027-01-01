import {draftProblems,measureDraft,repeatParagraphs} from '../continuity/draft';
import {outlineEvidence} from './evidence';
import {callerHint,outcomeHint} from '../continuity/quality/facts';
import {chronology,clean,passageIndex} from '../continuity/checks';
export interface BookRow{chapter:number;text:string;plot?:string}
export function reviewWindow(rows:readonly BookRow[],chapter:number){
  return rows.filter(r=>r.chapter<=chapter).sort((a,b)=>a.chapter-b.chapter).slice(-3);
}
export interface Finding{chapter:number;kind:string;detail:string;line?:number}
function dialogueShare(text:string){
  if(text.length<200)return;
  let end='',count=0;
  for(const c of text){
    if(end){
      if(c===end)end='';
      else count++;
    }else if(c==='“'||c==='"'||c==='「')end=c==='“'?'”':c==='「'?'」':'"';
    else if(c==='”'||c==='」')return;
  }
  return end?undefined:count/text.length;
}
export function scan(rows:BookRow[],target:number){
  const hits:Finding[]=[];
  const bodies=new Map<string,number>();
  const paragraphs=new Map<string,number>();
  const numbers=new Set<number>();
  const passage=passageIndex();
  const lengths:number[]=[];
  const shares:number[]=[];
  let prev:BookRow|undefined;
  for(const row of [...rows].sort((a,b)=>a.chapter-b.chapter)){
    const {chapter,text,plot}=row;
    const add=(kind:string,detail:string,line?:number)=>hits.push({chapter,kind,detail,line});
    const caller=plot&&callerHint(text,plot);
    if(caller)add('行动者待核',caller);
    const outcome=plot&&outcomeHint(text,plot);
    if(outcome)add('结果待核',outcome);
    for(const detail of draftProblems(text))add('正文异常',detail);
    if(numbers.has(chapter))add('章号','第 '+chapter+' 章存在多条记录，请核对版本');
    else if(prev&&chapter>prev.chapter+1)add('章号','第 '+prev.chapter+' 章之后跳至第 '+chapter+' 章，请核对缺章');
    numbers.add(chapter);
    const body=clean(text);
    const {count,outside,range}=measureDraft(text,target);
    if(outside)add('篇幅',count+' 字，'+range.description);
    const ratio=dialogueShare(body);
    if(ratio===undefined)shares.length=0;
    else{
      const avg=shares.reduce((a,b)=>a+b,0)/3;
      if(shares.length===3&&Math.abs(ratio-avg)>0.30)
        add('对白变化','引号内文字占比由前三章平均 '+Math.round(avg*100)+'% 变为 '+Math.round(ratio*100)+'%，核对是否符合场景');
      shares.push(ratio);
      if(shares.length>3)shares.shift();
    }
    const first=bodies.get(body);
    if(first!==undefined)add('重复正文','与第 '+first+' 章相同');
    else if(body.length>=40)bodies.set(body,chapter);
    const repeated=repeatParagraphs(text,chapter,paragraphs);
    if(first===undefined){
      for(const {line,source} of repeated)add('重复段落','第 '+line+' 行与第 '+source+' 章相同',line);
      const source=passage(body,chapter,!repeated.some(r=>r.source!==chapter));
      if(source!==undefined)add('重复片段','与第 '+source+' 章有连续 160 字重复，请核对是否有意引用');
    }
    const date=prev&&chronology(text,chapter,[{chapter:{index:prev.chapter},content:prev.text}]);
    if(date)add('日期',date);
    prev=row;
    if(plot)for(const {step,line,passages} of outlineEvidence(plot,text)){
      if(!line&&step.length>=4){
        if(passages)add('章纲线索待核','第 '+passages.map(p=>p.line).join('、')+' 行有部分线索，请核对「'+step.slice(0,60)+'」',passages[0]!.line);
        else add('章纲','请核对「'+step.slice(0,60)+'」');
      }
    }
    const starts=new Map<string,number[]>();
    text.split('\n').forEach((line,i)=>{
      const part=line.trim();
      if(!part||/^["“「]/.test(part))return;
      if(part.length>=12){
        const key=part.slice(0,5);
        const indexes=starts.get(key)??[];
        indexes.push(i+1);
        starts.set(key,indexes);
      }
    });
    for(const [key,lines] of starts)if(lines.length>=3)add('句式','「'+key+'」开头出现 '+lines.length+' 次',lines[0]);
    for(const action of ['深吸一口气','嘴角微扬','瞳孔骤缩','不由自主','心中一紧']){
      const count=body.split(action).length-1;
      if(count>=3)add('惯用表达','「'+action+'」出现 '+count+' 次');
    }
    const sentences=body.split(/[。！？]/).filter(Boolean);
    if(sentences.length>=10&&body.length>=300){
      const avg=body.length/sentences.length;
      const base=lengths.slice(-3).reduce((n,v)=>n+v,0)/3;
      if(lengths.length>=3&&(avg>base*1.8||avg<base*0.55))add('句长变化','平均句长从 '+Math.round(base)+' 字变为 '+Math.round(avg)+' 字，核对节奏');
      lengths.push(avg);
    }
  }
  return hits;
}
