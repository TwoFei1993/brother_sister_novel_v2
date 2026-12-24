import {useState} from 'react';
import type {Policy} from '@shared/manuscript/policy';
import {activeRelations} from '@shared/manuscript/story/relations';
type Props={hints?:{id:string;desc:string}[];value:Policy;change:(p:Policy)=>void};
const field='block rounded border bg-transparent p-2 w-full min-w-0';

export function StoryEditor({value:p,change,hints=[]}:Props){
  const [chapter,setChapter]=useState(1);
  const relations=p.relations??[];
  const links=p.links??[];
  return <div className="space-y-3">
    <details className="rounded border p-2">
      <summary>人物关系 · {relations.length} 条</summary>
      <p className="my-2 text-xs">关系按方向记录。同一方向从最近的生效章起采用新态度，同章以最后一条为准。</p>
      {relations.map((r,i)=><fieldset key={i} className="min-w-0 space-y-2 border-b py-2">
        <label>关系生效章<input className={field} type="number" min={1} value={r.from}
          onChange={e=>change({...p,relations:relations.map((v,j)=>i===j?{...v,from:+e.target.value}:v)})}/></label>
        {(['actor','target','state'] as const).map((k,t)=><label key={k} className="block">{['人物','对方','对对方的态度'][t]}
          <input maxLength={t===2?150:50} className={field} value={r[k]}
            onChange={e=>change({...p,relations:relations.map((v,j)=>i===j?{...v,[k]:e.target.value}:v)})}/></label>)}
        <button type="button" onClick={()=>change({...p,relations:relations.filter((_,j)=>i!==j)})}>移除关系</button>
      </fieldset>)}
      <button type="button" className="my-2 rounded border p-2" disabled={relations.length>=60}
        onClick={()=>change({...p,relations:[...relations,{from:chapter,actor:'',target:'',state:''}]})}>添加关系变化</button>
      <label className="block">预览章号<input type="number" min={1} className={field} value={chapter} onChange={e=>setChapter(+e.target.value)}/></label>
      {activeRelations(relations,chapter).map((r,i)=><p key={i} className="break-words py-1">{r.actor} → {r.target} · {r.state}</p>)}
    </details>
    <details className="rounded border p-2">
      <summary>剧情因果 · {links.length} 条</summary>
      <p className="my-2 text-xs">填写正文中能直接查找的短语，各至少两个字。全书体检会提示缺失、提前出现和失去铺垫的结果。请核对否定句、回忆及同义改写。</p>
      {links.map((r,i)=><fieldset key={i} className="min-w-0 space-y-2 border-b py-2">
        {(['from','cause','due','effect'] as const).map((k,t)=><label className="block" key={k}>{['铺垫章','前因短语','结果章','结果短语'][t]}
          <input className={field} type={t%2?'text':'number'} min={1} maxLength={80} value={r[k]}
            onChange={e=>change({...p,links:links.map((v,j)=>i===j?{...v,[k]:t%2?e.target.value:+e.target.value}:v)})}/></label>)}
        <label className="block">关联伏笔<select className={field} value={r.hintId??''}
          onChange={e=>change({...p,links:links.map((v,j)=>i===j?{...v,hintId:e.target.value||undefined}:v)})}>
          <option value="">不关联</option>
          {r.hintId&&!hints.some(h=>h.id===r.hintId)&&<option value={r.hintId}>原伏笔已移除</option>}
          {hints.map(h=><option key={h.id} value={h.id}>{h.desc}</option>)}
        </select></label>
        <button type="button" onClick={()=>change({...p,links:links.filter((_,j)=>i!==j)})}>移除因果</button>
      </fieldset>)}
      <button type="button" disabled={links.length>=40} className="mt-2 rounded border p-2"
        onClick={()=>change({...p,links:[...links,{from:1,cause:'',due:2,effect:''}]})}>添加剧情因果</button>
    </details>
  </div>
}
