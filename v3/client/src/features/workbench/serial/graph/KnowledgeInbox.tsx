import {useState} from 'react';
import {apiFetch} from '../../../../api/client';
import type {Work} from '@shared/work';
import type {Decision,Suggestion} from '@shared/manuscript/extraction/schema';

function title(s:Suggestion){
  switch(s.kind){
    case 'alias':return s.role+' · '+s.name+' → '+s.alias;
    case 'knowledge':return '认知 · '+(s.source||'亲历')+' → '+s.name+' · '+s.fact;
    case 'cause':return '因果 · '+s.cause+' → '+s.effect;
    case 'hint':return '伏笔 · '+s.desc;
  }
}
type Props={work:Work;dirty:boolean;busy:boolean;lock:(v:boolean)=>void;saved:(w:Work)=>void};

export function KnowledgeInbox({work,dirty,busy,lock,saved}:Props){
  const [error,fail]=useState('');
  const pending=(work.memoryHistory??[]).flatMap(s=>(s.candidates??[]).map((c,index)=>({
    ...c,index,fingerprint:s.fingerprint
  })));
  async function choose(fingerprint:string,index:number,accept:boolean){
    if(dirty||busy)return;
    lock(true);
    fail('');
    try{
      const body:Decision={revision:work.revision,fingerprint,index,accept};
      const next=await apiFetch<Work>('/api/works/'+work.id+'/graph-decision',{
        method:'POST',body:JSON.stringify(body)});
      saved(next);
    }catch(e){fail(e instanceof Error?e.message:'处理失败，请刷新后重试')}
    finally{lock(false)}
  }
  if(!pending.length&&!work.settings.writingPolicy?.graphExtract)return null;
  return <details className="mb-3 rounded border p-3 text-sm break-words" data-testid="knowledge-inbox">
    <summary>待确认知识 · {pending.length} 条</summary>
    <p className="my-2 text-xs">保留最近 32 次记忆快照。请对照引文核实含义，先采纳来源，再采纳转告。采纳或忽略会立即保存，改稿后会重新校验版本。</p>
    {dirty&&<p role="status">先保存记忆区的编辑，再处理候选。</p>}
    {error&&<p role="alert">{error}</p>}
    {!pending.length&&<p>暂无待确认条目。</p>}
    <div className="max-h-96 overflow-y-auto">
      {pending.map(({item,line,effectLine,index,fingerprint})=>
        <article className="space-y-2 border-t py-3" key={fingerprint+':'+index}>
          <strong>{title(item)}</strong>
          <blockquote className="border-l-2 pl-2">第 {item.chapter} 章第 {line} 行 · {item.quote}</blockquote>
          {item.kind==='cause'&&<blockquote className="border-l-2 pl-2">第 {item.due} 章第 {effectLine} 行 · {item.effectQuote}</blockquote>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded border px-3 py-2" disabled={busy||dirty}
              onClick={()=>void choose(fingerprint,index,true)}>采纳并保存</button>
            <button type="button" className="px-3 py-2 underline" disabled={busy||dirty}
              onClick={()=>void choose(fingerprint,index,false)}>忽略此条</button>
          </div>
        </article>)}
    </div>
  </details>;
}
