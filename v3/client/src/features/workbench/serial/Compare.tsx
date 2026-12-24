import {useState} from 'react';
import type {Message} from '@shared/message';
import {saveRevision} from '../review/ChapterSelection';
import {useWorkStore} from '../../../stores/work';
import {loadFullBook} from '../../studio/allChapters';

export function Compare({chapter:m}:{chapter:Message}){
  const {work,messages,hasMore}=useWorkStore();
  const [id,pick]=useState('');
  const [query,set]=useState('');
  const others=m.swipes.filter((_,i)=>i!==m.swipeId);
  const old=others.find(v=>v.id===id)??others[0];
  if(!old||!work)return null;
  const current=m.content.split('\n');
  const before=old.content.split('\n');
  const term=query.trim();
  const changed=before.flatMap(line=>line.split(/[，。！？；\s]/)).filter(s=>s.length>=5&&!m.content.includes(s));
  const echoes=hasMore?[]:messages.flatMap(row=>{
    if(!row.chapter||row.chapter.index<=(m.chapter?.index??0))return [];
    const phrase=changed.find(s=>row.content.includes(s));
    return phrase?[{chapter:row.chapter.index,phrase}]:[];
  });
  const matches=term?messages.filter(row=>row.chapter&&row.chapter.index>(m.chapter?.index??0)&&row.content.includes(term)):[];
  return <details className="rounded border p-2">
    <summary>版本对比与后文影响</summary>
    <select className="my-2 w-full rounded border bg-transparent p-2" value={old.id} onChange={e=>pick(e.target.value)}>
      {others.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
    </select>
    <p>按行号对照。插入或删除段落会使行号错位，采纳前请核对。</p>
    <div className="max-h-64 overflow-auto">
      {Array.from({length:Math.max(current.length,before.length)},(_,i)=>before[i]!==current[i]&&<article key={i} className="border-b py-2">
        <strong>第 {i+1} 行</strong><p>对照稿 · {before[i]??'无'}</p><p>当前稿 · {current[i]??'无'}</p>
        {before[i]?.trim()&&current[i]!==undefined&&<button type="button" className="underline" onClick={()=>{
          const lines=[...current]; lines[i]=before[i]!;
          if(confirm('替换当前行并另存为待核对候选？'))void saveRevision(work.id,m,lines.join('\n'),true);
        }}>采纳对照行并另存</button>}
      </article>)}
    </div>
    {hasMore?<button type="button" onClick={()=>void loadFullBook(work.id)}>加载完整目录</button>:<>
      {echoes.length>0&&<p>后文仍含对照稿已删除的措辞，点击核对。</p>}
      {echoes.map(a=><button type="button" key={a.chapter} className="block underline" onClick={()=>set(a.phrase)}>第 {a.chapter} 章 · {a.phrase.slice(0,36)}</button>)}
      <input className="my-2 w-full rounded border bg-transparent p-2" value={query} onChange={e=>set(e.target.value)} placeholder="输入发生变化的旧事实，查找后文原句"/>
      {term&&<p>后文精确匹配 {matches.length} 章，需人工核对。</p>}
      {matches.map(row=><p key={row.id}>第 {row.chapter?.index} 章 · {row.content.slice(Math.max(0,row.content.indexOf(term)-35),row.content.indexOf(term)+55)}</p>)}
    </>}
  </details>
}