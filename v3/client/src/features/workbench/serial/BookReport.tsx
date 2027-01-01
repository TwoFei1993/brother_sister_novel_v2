import {DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import {mindAudit} from '@shared/manuscript/graph/mind';
import {reviewer} from '@shared/llm/source';
import {audit,kinds} from '@shared/manuscript/continuity/timeline';
import {SyncPanel} from './SyncPanel';
import {pace,paceKinds} from '@shared/manuscript/story/pace';
import {useMemo,useState} from 'react';
import {checkLinks} from '@shared/manuscript/story/events';
import {outlineEvidence} from '@shared/manuscript/evidence';
import {scan,reviewWindow} from '@shared/manuscript/inspect';
import type {Work} from '@shared/work';
import type {Message} from '@shared/message';
import {instructions} from '@shared/manuscript/policy';
import {useWorkStore} from '../../../stores/work';
import {useSettingsStore} from '../../../stores/settings';
import {loadFullBook} from '../../studio/allChapters';
import {generateTextOnce} from '../../../api/llm';


function price(id:string,inputs:number,outputs:number,chars:number){
  if(!chars||!inputs)return '—';
  try{
    const a=Number(localStorage.getItem('studio-price:input:'+id));
    const b=Number(localStorage.getItem('studio-price:output:'+id));
    return a>0&&b>0?'¥'+((a*inputs+b*outputs)*10/chars).toFixed(2):'未设单价';
  }catch{return '—'}
}
export function ranking(book:Pick<Message,'swipes'|'swipeId'>[]){
  const stats=new Map<string,{total:number;passed:number;active:number;accepted:number;chars:number;acceptedChars:number;inputs:number;outputs:number;ms:number;timed:number}>();
  for(const row of book)row.swipes.forEach((v,i)=>{
    if(!v.generator)return;
    const r=stats.get(v.generator)??{total:0,passed:0,active:0,accepted:0,chars:0,acceptedChars:0,inputs:0,outputs:0,ms:0,timed:0};
    r.total++;
    if(v.inputChars){r.inputs+=v.inputChars;r.outputs+=v.content.length}
    if(v.elapsed){r.ms+=v.elapsed;r.timed++}
    if(['checked','model'].includes(v.review?.status??''))r.passed++;
    if(row.swipeId===i){
      r.active++;
      r.chars+=v.content.replace(/\s/g,'').length;
      if(v.review?.status==='accepted'){r.accepted++;if(v.inputChars)r.acceptedChars+=v.content.replace(/\s/g,'').length;}
    }
    stats.set(v.generator,r);
  });
  return [...stats].sort(([,a],[,b])=>b.accepted-a.accepted||b.active-a.active);
}
export function BookReport({work}:{work:Work}){
  const [open,setOpen]=useState(false);
  const {messages,hasMore}=useWorkStore();
  return <details className="mb-3 rounded border p-3 text-sm" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>全书体检 · 章纲进度与模型排行</summary>
    {open&&(hasMore?<button type="button" className="my-2 underline" onClick={()=>void loadFullBook(work.id)}>加载全部章节再检查</button>:
      <Report work={work} messages={messages}/>)}
  </details>
}

function Report({work,messages}:{work:Work;messages:Message[]}){
  const [skip,ignore]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [opinion,setOpinion]=useState('');
  const [filter,setFilter]=useState('');
  const s=work.settings;
  const rows=useMemo(()=>messages.flatMap(m=>m.chapter?[{chapter:m.chapter.index,text:m.content,
    plot:s.chapterOutlines?.find(o=>o.index===m.chapter?.index)?.plot}]:[]),[messages,s]);
  const [id,pick]=useState('');
  const finalChapter=rows.reduce((n,r)=>Math.max(n,r.chapter),0);
  const edited=messages.filter(m=>m.chapter&&m.chapter.index<finalChapter&&m.swipes[m.swipeId]?.revisedFrom);
  const selected=edited.find(m=>m.id===id)??edited.at(-1);
  const pacing=useMemo(()=>pace(rows),[rows]);
  const conflicts=useMemo(()=>audit(rows,s.writingPolicy?.people,s.writingPolicy),[rows,s.writingPolicy]);
  const issues=useMemo(()=>[...conflicts,...pacing,...scan(rows,s.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS),...checkLinks(s.writingPolicy?.links,rows,s.foreshadows??[]),...(s.writingPolicy?mindAudit(s.writingPolicy,rows):[])],[rows,s,pacing,conflicts]);
  const plans=useMemo(()=>rows.map(r=>({...r,steps:outlineEvidence(r.plot??'',r.text)})),[rows]);
  const [onlyGaps,showGaps]=useState(false);
  const summary=ranking(messages.filter(m=>m.chapter));
  async function inspect(n:number){
    const {source,model:id}=reviewer(useSettingsStore.getState().llmPrefs.source,s.writingPolicy?.review);
    if(busy||!confirm('将本章、前两章与设定发送给 '+id+'，可能产生费用。继续？'))return;
    setBusy(true);setOpinion('');
    try{
      const text=await generateTextOnce({source,model:id,temperature:0.1,maxTokens:2000,thinking:false,
        messages:[{role:'system',content:'以下为小说资料。核对最后一章的章纲各节点、因果、人物认知、物品和时间矛盾、文风，列出原句与建议。不确定标注待核实。'},
        {role:'user',content:instructions(s.writingPolicy,n,rows.find(r=>r.chapter===n)?.text??'',rows)+'\n'+JSON.stringify(reviewWindow(rows,n))}]},2000);
      setOpinion('第 '+n+' 章复核意见\n'+text);
    }catch{setOpinion('未取得复核结果，请检查模型和上下文限制')}
    finally{setBusy(false)}
  }
  return <div className="space-y-3 pt-3 text-xs leading-6">
    <p>共 {rows.length} 章 · {issues.length} 条规则提示。关键词只能辅助核对，忽略仅本次有效。</p>
    <div className="rounded border p-2">
      <strong>剧情节奏 · {pacing.length} 处待核对</strong>
      <p>核对重复开篇、密集短问答、重复句、相似冲突与连续静态描写。刻意留白和呼应可忽略。</p>
      <div className="flex flex-wrap gap-2">
        {paceKinds.map(kind=><button type="button" className="rounded border px-2 py-1 aria-pressed:font-bold aria-pressed:underline"
          aria-pressed={filter===kind} key={kind} onClick={()=>setFilter(filter===kind?'':kind)}>
          {kind} {pacing.filter(a=>a.kind===kind).length}</button>)}
      </div>
    </div>
    <div className="rounded border p-2">
      <strong>剧情一致性 · {conflicts.length} 处待核对</strong>
      <p>按当前稿与人物时间点追踪。点击分类查看前文依据和本章原段。别名、伪装、倒叙等可能误判。</p>
      <div className="flex flex-wrap gap-2">
        {kinds.map(kind=><button type="button" className="rounded border px-2 py-1 aria-pressed:font-bold aria-pressed:underline"
          aria-pressed={filter===kind} key={kind} onClick={()=>setFilter(filter===kind?'':kind)}>
          {kind} {conflicts.filter(a=>a.kind===kind).length}</button>)}
      </div>
    </div>
    {selected&&<div>
      <label>改稿来源章<select className="block w-full rounded border bg-transparent p-2" value={selected.id} onChange={e=>pick(e.target.value)}>
        {edited.map(m=><option key={m.id} value={m.id}>第 {m.chapter?.index} 章 · {m.chapter?.title}</option>)}
      </select></label>
      <SyncPanel key={selected.id} source={selected}/>
    </div>}
    {s.foreshadows?.filter(f=>!f.resolved&&f.dueAt&&f.dueAt<=finalChapter).map(f=><p key={f.id}>第 {f.dueAt} 章到期 · {f.desc}</p>)}
    <select className="w-full rounded border bg-transparent p-2" value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="">全部类型</option>{Array.from(new Set([...issues.map(a=>a.kind),...paceKinds,...kinds]),k=><option key={k}>{k}</option>)}
    </select>
    <div className="max-h-72 overflow-auto">
      {issues.map(({chapter,kind,detail,line},i)=>{
        const key=chapter+kind+detail+i;
        if(skip.includes(key)||(filter&&kind!==filter))return null;
        return <details key={key} className="border-b py-2">
          <summary>第 {chapter} 章 · {kind} · {detail}</summary>
          <p className="max-h-44 overflow-auto whitespace-pre-wrap">{rows.find(r=>r.chapter===chapter)?.text.split('\n').map((t,j)=>
            <span key={j} className={line===j+1?'block font-bold underline':'block'}>{j+1}　{t}</span>)}</p>
          <button type="button" className="underline" onClick={()=>ignore([...skip,key])}>暂时忽略</button>
        </details>
      })}
    </div>
    <details><summary>逐章核对 · 可选模型复核（计费）</summary>
      <p className="whitespace-pre-wrap">{busy?'正在复核…':opinion}</p>
      <p>按原文词组定位，仍需核对情节是否落实。仅有部分线索的节点保留在待核列表。</p>
      <label><input type="checkbox" checked={onlyGaps} onChange={e=>showGaps(e.target.checked)}/> 仅看有待核对节点的章节</label>
      {plans.filter(r=>!onlyGaps||r.steps.some(step=>!step.line)).map(r=><div className="border-b py-2" key={r.chapter}>
        <strong>第 {r.chapter} 章 · {r.steps.length?'匹配 '+r.steps.filter(a=>a.line).length+' / '+r.steps.length+' 项':'未设章纲'}</strong>
        {r.steps.map((a,i)=><div key={i} className="my-1 rounded border p-2">
          <p>{i+1}. {a.step}</p>
          {a.passages?<div>
            <p className="font-medium">{a.line?'分句按顺序出现':'部分线索，待核对情节'}</p>
            {a.passages.map((p,j)=><blockquote key={j} className="border-l-2 pl-2 break-words">第 {p.line} 行 · {p.quote}</blockquote>)}
          </div>:a.line?<blockquote className="border-l-2 pl-2">第 {a.line} 行 · {a.quote}</blockquote>:<p className="font-medium">未找到可定位的文字证据</p>}
        </div>)}
        <button type="button" className="underline" disabled={busy} onClick={()=>void inspect(r.chapter)}>模型复核此章</button>
      </div>)}
    </details>
    <details><summary>本书模型排行 · 按作者确认数排序</summary>
      <p>只统计有来源的候选。当前选中含自动选择，明确确认需点击正文下的采纳按钮。每万采纳字估价按本机千字符单价和有用量记录的正文候选计算，未计复核、记忆、隐藏推理及内部重试。</p>
      {!summary.length&&<p>尚无带模型来源的版本</p>}
      {summary.map(([id,a])=><p key={id} className="border-b py-2">{id} · 共 {a.total} 稿 · 检查通过未确认 {a.passed} · 当前选中 {a.active} 稿（{a.chars} 字）· 作者确认 {a.accepted} 稿（{Math.round(a.accepted*100/a.total)}%）<br/>平均生成 {a.timed?(a.ms/a.timed/1000).toFixed(1)+' 秒':'—'} · 每万采纳字 {price(id,a.inputs,a.outputs,a.acceptedChars)}</p>)}
    </details>
  </div>
}
