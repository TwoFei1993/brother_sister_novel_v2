import {useEffect,useRef,useState} from 'react';
import {selectBatch} from '@shared/manuscript/range';
import type {Work} from '@shared/work';
import type {RebuildPlan} from '@shared/manuscript/policy';
import {apiFetch} from '../../../api/client';
import {getWork} from '../../../api/works';
import {useSettingsStore} from '../../../stores/settings';

/** lock：重建进行中让宿主把记忆设置整块锁住（重建要几分钟到几十分钟，期间改的设置会在收尾同步时被冲掉） */
export function Rebuild({work,dirty,saved,lock}:{work:Work;dirty:boolean;saved:(w:Work)=>void;lock?:(on:boolean)=>void}){
  const [plan,setPlan]=useState<RebuildPlan>();
  const [start,setStart]=useState(0);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const stop=useRef(false);
  const live=useRef(true);
  useEffect(()=>{live.current=true;return ()=>{stop.current=true;live.current=false}},[]);
  const {source,model:main}=useSettingsStore(s=>s.llmPrefs);
  const model=work.settings.writingPolicy?.memory||main;
  const [limit,setLimit]=useState(0);
  const {todo,remaining,chars}=selectBatch(plan,start,limit);
  const actual=todo[0];
  const price=(unit:string)=>Number(localStorage.getItem('studio-price:'+unit+':'+source+'/'+model));
  function post(chapter?:number,revision?:number){
    return apiFetch<RebuildPlan>('/api/works/'+work.id+'/rebuild',{method:'POST',
      body:JSON.stringify(chapter?{chapter,revision,source,model,stamp:plan?.stamp}:{})});
  }
  async function run(check:boolean){
    if(busy||(!check&&!todo.length))return;
    if(!check && !confirm('第 '+actual+' 至 '+todo.at(-1)+' 章，共 '+todo.length+' 次调用，发送给 '+model+'，产生费用，并从起始章起替换自动记忆、清除旧摘要。已保存正文不变。继续？'))return;
    stop.current=false;setBusy(true);setNote('');
    if(!check)lock?.(true);
    let changed=false;
    try{
      if(check){
        setPlan(undefined);
        const data=await post();
        setPlan(data);
        setStart(data.resume);
        if(data.revision!==work.revision)setNote('资料已更新，请重新打开作品。');
        return;
      }
      let revision=plan?.revision;
      for(const chapter of todo){
        if(stop.current)break;
        setNote('正在重建第 '+chapter+' 章');
        const data=await post(chapter,revision);
        revision=data.revision;changed=true;
        setPlan(data);setStart(data.resume);
      }
      setNote(stop.current?'已暂停，可继续':remaining?'本批完成，剩余 '+remaining+' 章，确认后继续':'重建完成');
    }catch(e){setNote(e instanceof Error?e.message:'重建中断');}
    finally{
      if(changed && live.current){
        try{const next=await getWork(work.id);if(live.current)saved(next)}
        catch{setNote('已写入，请刷新后核对')}
      }
      setBusy(false);
      lock?.(false);
    }
  }
  const estimate=plan && price('input') && price('output')?
    '约 ¥'+((chars+todo.length*1000)*price('input')/1000+todo.length*price('output')).toFixed(2):'未设单价';
  return <div className="my-3 space-y-2 rounded border p-3 text-xs leading-6">
    <button type="button" className="underline" disabled={busy} onClick={()=>void run(true)}>检查有效记忆与重建范围（免费）</button>
    {plan && <><p>有效快照 {plan.valid?'第 '+plan.valid+' 章':'暂无'} · 最近逐章重建 {plan.rebuilt||'无'} · 共 {plan.chapters.length} 章</p>
    {!!plan.invalidated&&<p>改稿影响了 {plan.invalidated} 条快照。仅使用与当前正文一致的记录。</p>}
    {!!plan.chapters.length && <><label>起始章 <select className="rounded border bg-inherit p-1" disabled={busy} value={start} onChange={e=>setStart(+e.target.value)}>
      {!start&&<option value={0}>已完成</option>}
      {plan.chapters.map(n=><option key={n} value={n}>第 {n} 章</option>)}</select></label>
      <label className="block">本批调用上限（0 不限）
        <input type="number" min="0" step="1" value={limit} disabled={busy} className="ml-2 w-20 rounded border bg-transparent px-2"
          onChange={e=>setLimit(Number(e.target.value))}/>
      </label>
      {!!actual&&actual!==start&&<p>为补齐缺口，将从第 {actual} 章开始重建。</p>}
      <p>从第一章或有效快照下一章开始。{model} · 本批 {todo.length} 次调用 · 正文 {chars} 字符 · {todo.length?estimate:'—'}（每章额外输入、输出各千字符估算）</p>
      {busy?<button type="button" onClick={()=>{stop.current=true;setNote('本章结束后暂停')}}>暂停重建</button>:
        <button type="button" className="rounded border px-3 py-2 disabled:opacity-50" disabled={!model||!todo.length||dirty||plan.revision!==work.revision} onClick={()=>void run(false)}>确认范围并重建</button>}
      {dirty&&<p>先保存下方记忆设置，再检查范围。</p>}</>}</>}
    <p role="status">{note}</p>
  </div>;
}