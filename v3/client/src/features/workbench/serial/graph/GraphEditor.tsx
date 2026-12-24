import type {Policy} from '@shared/manuscript/policy';
import {selection,defaultBudget} from '@shared/manuscript/graph/flow/select';
import {canonical} from '@shared/manuscript/graph/mind';
import {roots,trace} from '@shared/manuscript/graph/chain';
import {useMemo,useState} from 'react';
import {suggest} from '@shared/manuscript/graph/identity';
import {useWorkStore} from '../../../../stores/work';

type Props={value:Policy;change:(p:Policy)=>void};
const field='block min-w-0 w-full rounded border bg-transparent p-2';
const action='rounded border px-3 py-2';
export function GraphEditor({value:p,change}:Props){
  const {aliases=[],knowledge=[],links=[]}=p;
  const messages=useWorkStore(state=>state.messages);
  const more=useWorkStore(state=>state.hasMore);
  const [scan,setScan]=useState(false);
  const suggestions=useMemo(()=>scan&&!more?suggest(messages.flatMap(m=>m.chapter?
    [{chapter:m.chapter.index,text:m.content}]:[])):[],[scan,more,messages]);
  const [n,setChapter]=useState(1);
  const [focus,setFocus]=useState('');
  const [preview,show]=useState(false);
  const plan=useWorkStore(state=>state.work?.settings.chapterOutlines?.find(o=>o.index===n));
  const sample=useMemo(()=>preview&&!more?selection(p,n,[plan?.title,plan?.plot,focus].filter(Boolean).join(' '),
    messages.flatMap(m=>m.chapter&&m.chapter.index<n?[{chapter:m.chapter.index,text:m.content}]:[])):undefined,
    [preview,more,p,n,plan,focus,messages]);
  const [root,pick]=useState(0);
  const nodes=roots(links);
  const start=nodes[root];
  const person=canonical(p,focus.trim(),n);
  const entries=knowledge.filter(k=>k.from<=n).sort((a,b)=>a.from-b.from);
  return <details className="space-y-3 rounded border p-2 break-words">
    <summary>全书剧情知识图谱 · {aliases.length} 个别名 · {knowledge.length} 条认知</summary>
    <p className="text-xs">按正文登记，保存记忆后生效。真名作为同一人的唯一标识。别名只在指定章段有效，重名时请用真名。</p>
    <label className="block">图谱预算（估算 Token）
      <input type="range" min={1000} max={2000} step={1} className="block w-full"
        value={p.graphBudget??defaultBudget} onChange={e=>change({...p,graphBudget:+e.target.value})}/>
      <span>{p.graphBudget??defaultBudget} · 仅限制图谱，保留完整条目，优先事实与因果。</span>
    </label>
    <details className="rounded border p-2" onToggle={e=>show(e.currentTarget.open)}>
      <summary>第 {n} 章提示词预览</summary>
      <p>按下方章号、人物和章纲估算。实际生成还会参考本次指令。预算外的条目仍保留在全书体检中。</p>
      {sample?<><strong>预计 {sample.tokens} / {sample.budget} Token · 预算省略 {sample.skipped} 条</strong>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans">{sample.text||'本章暂无匹配条目'}</pre></>:
        more&&<p>请先加载全部章节。</p>}
    </details>
    {more?<p>请先在全书体检加载全部章节，再识别身份。</p>:
      <button type="button" className={action} onClick={()=>setScan(!scan)}>{scan?'收起身份候选':'从全书识别身份'}</button>}
    {scan&&!more&&<div className="max-h-56 overflow-auto">
      <p>识别到 {suggestions.length} 条明确表述，请核对姓名和生效章。</p>
      {suggestions.map(({line,quote,...a},i)=>{
        const present=aliases.some(b=>a.name===b.name&&a.alias===b.alias&&b.from<=a.from&&(!b.until||b.until>=a.from));
        return <p key={i}>第 {a.from} 章第 {line} 行 · {quote}
          <button type="button" className={action} disabled={present||aliases.length>=120}
            onClick={()=>change({...p,aliases:[...aliases,a]})}>{present?'已登记':'采用'+a.kind}</button></p>;
      })}
    </div>}
    {aliases.map((a,i)=>{
      const edit=(patch:Partial<typeof a>)=>change({...p,aliases:aliases.map((v,j)=>i===j?{...v,...patch}:v)});
      return <fieldset className="min-w-0 space-y-2 border-b pb-2" key={i}>
        <legend>身份 {i+1}</legend>
        <label className="block">真名<input className={field} value={a.name} maxLength={50} onChange={e=>edit({name:e.target.value})}/></label>
        <label className="block">别名或伪装身份<input className={field} value={a.alias} maxLength={50} onChange={e=>edit({alias:e.target.value})}/></label>
        <label className="block">类型<select className={field} value={a.kind} onChange={e=>edit({kind:e.target.value as typeof a.kind})}>
          {['化名','称谓','伪装'].map(k=><option key={k}>{k}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-2">
          <label>起始章<input className={field} type="number" min={1} value={a.from} onChange={e=>edit({from:+e.target.value})}/></label>
          <label>截止章（含）<input className={field} type="number" min={a.from} placeholder="长期" value={a.until??''}
            onChange={e=>edit({until:e.target.value?+e.target.value:undefined})}/></label>
        </div>
        <button type="button" onClick={()=>change({...p,aliases:aliases.filter((_,j)=>j!==i)})}>移除此身份</button>
      </fieldset>;
    })}
    <button className={action} type="button" disabled={aliases.length>=120}
      onClick={()=>change({...p,aliases:[...aliases,{name:'',alias:'',kind:'化名',from:n}]})}>添加身份</button>
    <p className="text-xs">同一事实请使用相同短语。同章按登记顺序传播，先登记消息来源，再登记听者。</p>
    {knowledge.map((k,i)=><fieldset key={i} className="min-w-0 space-y-2 border-b pb-2">
      <legend>认知 {i+1}</legend>
      {(['name','fact','from','source'] as const).map((key,t)=><label className="block" key={key}>
        {['获知人物','事实短语','获知章','告知人（留空为亲历）'][t]}
        <input className={field} type={key==='from'?'number':'text'} min={1} maxLength={key==='fact'?120:50} value={k[key]}
          onChange={e=>change({...p,knowledge:knowledge.map((v,j)=>i===j?{...v,[key]:key==='from'?+e.target.value:e.target.value}:v)})}/>
      </label>)}
      <button type="button" onClick={()=>change({...p,knowledge:knowledge.filter((_,j)=>j!==i)})}>移除此认知</button>
    </fieldset>)}
    <button type="button" className={action} disabled={knowledge.length>=300}
      onClick={()=>change({...p,knowledge:[...knowledge,{name:focus,fact:'',source:'',from:n}]})}>添加获知记录</button>
    <section className="space-y-2 rounded border p-2">
      <strong>按章查看登记记录</strong>
      <label className="block">截至第几章<input className={field} type="number" min={1} value={n} onChange={e=>setChapter(+e.target.value)}/></label>
      <label className="block">人物或当章别名<input className={field} value={focus} placeholder="全部人物" onChange={e=>setFocus(e.target.value)}/></label>
      {person===undefined&&<p>称呼有歧义，请输入真名。</p>}
      {aliases.filter(a=>a.from<=n&&(!a.until||a.until>=n)&&(!focus||a.name===person)).map((a,i)=>
        <p key={i}>{a.name} · {a.kind}「{a.alias}」{canonical(p,a.alias,n)===undefined?'（有歧义）':''}</p>)}
      {entries.map((k,i)=>{
        const target=canonical(p,k.name,k.from);
        if(focus&&(!person||person!==target))return null;
        return <p className="border-l-2 pl-2" key={i}>第 {k.from} 章 · {k.source?canonical(p,k.source,k.from)??'来源有歧义':'亲历'} → {target??'人物有歧义'} · {k.fact}</p>;
      })}
      <p className="text-xs">此处展示登记内容。保存后在全书体检中检查来源、提前知情和失效伏笔。</p>
    </section>
    <strong className="block">因果链预览</strong>
    <p className="text-xs">在下方「剧情因果」中添加连线。上一条的结果章和短语与下一条的前因完全一致时，自动接续。</p>
    {!!nodes.length&&<label className="block">追踪起点<select className={field} value={root} onChange={e=>pick(+e.target.value)}>
      {nodes.map((a,i)=><option key={i} value={i}>第 {a.chapter} 章 · {a.text}</option>)}</select></label>}
    {start&&trace(links,start.chapter,start.text).map((step,i)=><p key={i} className="border-l-2 pl-2">第 {step.depth} 层 · {step.path}</p>)}
  </details>;
}
