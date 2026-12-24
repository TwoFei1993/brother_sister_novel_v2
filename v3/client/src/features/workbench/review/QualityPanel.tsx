import {useState} from 'react';
import {Compare} from '../serial/Compare';
import type { Message } from '@shared/message';
import { chronology, diagnose } from '@shared/continuity/checks';
import { chapterRange } from '@shared/hooks/chapter-length';
import { bodyLength } from '@shared/hooks/novel-review';
import { useWorkStore } from '../../../stores/work';
import { useSettingsStore } from '../../../stores/settings';
import { rewritePrompt } from './quality-rewrite';
import { generateTextOnce } from '../../../api/llm';
import { saveRevision } from './ChapterSelection';
import { loadFullBook } from '../../studio/allChapters';

export default function QualityPanel({chapter,target}:{chapter:Message;target?:number}){
  const [open,setOpen]=useState(false);
  return <details className="my-2 rounded border p-2 text-xs" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer">查重、评分与局部重写</summary>
    {open && <Report key={chapter.id+':'+chapter.swipeId} chapter={chapter} target={target}/>}
  </details>;
}

function Report({chapter,target}:{chapter:Message;target?:number}){
  const {messages,work,hasMore}=useWorkStore();
  const [draft,setDraft]=useState<{source:Message;line:number;text:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lines=chapter.content.split('\n');
  const {duplicate,lines:hits}=diagnose(chapter.content,chapter.chapter?.index??0,messages);
  const length=bodyLength(chapter.content);
  const range=target?chapterRange(target):null;
  const pending=chapter.swipes[chapter.swipeId]?.review?.status==='pending';
  const timeline=chronology(chapter.content,chapter.chapter?.index??0,messages);
  const penalties=[
    [timeline?10:0,timeline],
    [duplicate!==undefined?60:0,'与第'+duplicate+'章正文明显重复'],
    [Math.min(hits.length*10,30),'近似长段落'],
    [range && (length<range.min||length>range.max)?20:0,'篇幅超出目标范围'],
    [pending?20:0,'待复核'],
  ] as const;
  const score=length?Math.max(0,100-penalties.reduce((sum,[p])=>sum+p,0)):0;
  async function rewrite(i:number){
    if(busy) return;
    setBusy(true);setError('');setDraft(undefined);
    const prefs=useSettingsStore.getState().llmPrefs;
    try{
      const text=(await generateTextOnce({source:prefs.source,model:prefs.model,temperature:0.6,
        maxTokens:3000,thinking:prefs.thinking!==false,
        // 质量面板的段落重写提示词（对白规则 + 段落约束 / 后文衔接），见 ./quality-rewrite
        messages:[{role:'user',content:rewritePrompt({selection:lines[i]!,contextBefore:lines.slice(Math.max(0,i-3),i).join('\n'),
          policy:work?.settings.writingPolicy,chapterIndex:chapter.chapter?.index,contextAfter:lines[i+1]})}]},3000)).trim();
      if(!text) throw Error('未返回正文');
      setDraft({source:chapter,line:i,text});
    }catch(e){setError(e instanceof Error?e.message:'重写失败');}
    finally{setBusy(false);}
  }
  return <div className="space-y-2 py-2 leading-6">
    <Compare chapter={chapter}/>
    <p>规则分 {score}/100 · 仅检查已加载内容，不代表文学水平</p>
    {hasMore && work && <button type="button" className="underline" onClick={()=>void loadFullBook(work.id)}>加载全书再检查</button>}
    {penalties.map(([p,label])=>p>0?<p key={label}>{label} −{p}</p>:null)}
    {hits.map(i=><div key={i} className="rounded border p-2">
      <p>第 {i+1} 行 · 疑似与本章或前两章重复</p><p>{lines[i]}</p>
      <button type="button" className="rounded border px-3" disabled={busy} onClick={()=>void rewrite(i)}>模型重写此段（可能计费）</button>
      {draft?.line===i && draft.source===chapter && work && <>
        <textarea className="block w-full rounded border bg-transparent p-2" rows={5} value={draft.text}
          onChange={e=>setDraft({...draft,text:e.target.value})}/>
        <button type="button" disabled={!draft.text.trim()} onClick={async()=>{
          const copy=[...lines];copy[i]=draft.text;
          if(await saveRevision(work.id,chapter,copy.join('\n'),true)) setDraft(undefined);
        }}>另存为新版本</button>
      </>}
    </div>)}
    {busy && <p>正在生成候选段落…</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
