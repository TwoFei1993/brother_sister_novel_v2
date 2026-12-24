import Trash from './Trash';
import LocalTasks from './LocalTasks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cost, unitLabels, type Usage, type RecentTask } from '@shared/hooks/usage';
import { apiFetch } from '../../api/client';
import { listWorks } from '../../api/works';
import { fetchActiveTasks, phaseLabel, type ActiveTask } from '../../lib/activeTasks';

interface Overview {recent: RecentTask[]; usage: Usage[]}
const key = (row: Usage) => 'studio-price:' + row.unit + ':' + row.model;
function saved(row: Usage) {
  try { return localStorage.getItem(key(row)) ?? ''; } catch { return ''; }
}

function Costs({ rows: all }: {rows: Usage[]}) {
  const rows=all.filter(r=>r.unit!=='passed'&&r.unit!=='pending');
  const quality=all.filter(r=>r.unit==='passed'||r.unit==='pending');
  const [prices,setPrices] = useState<Record<string,string>>({});
  const [warning,setWarning] = useState(false);
  const price = (r: Usage) => prices[key(r)] ?? saved(r);
  const total = rows.reduce((n,r) => n + cost(r,Number(price(r))),0);
  return <section className="space-y-2">
    {quality.length>0 && <div className="space-y-2 rounded border p-3">
      <h3 className="font-semibold">小说生成通过率</h3>
      <p className="text-xs">每次生成复核只记一次最终结果，自动修订后通过也计通过。人工确认不会改写记录。</p>
      {[...new Set(quality.map(r=>r.model))].map(model=>{
        const count=(unit:Usage['unit'])=>quality.find(r=>r.model===model&&r.unit===unit)?.quantity??0;
        const passed=count('passed'),total=passed+count('pending');
        return <p className="break-all" key={model}>{model} · 通过 {passed}/{total}（{Math.round(100*passed/Math.max(1,total))}%）</p>;
      })}
    </div>}
    <h3 className="font-semibold">全站用量 · 已填单价估算 ¥{total.toFixed(3)}</h3>
    <p className="text-xs leading-5">从启用记录起累计。单价按下列单位填写，保存在本机。字符不是计费 Token，视频按归档次数计算，含上传。未填价格的项目不计入合计，实际费用以服务商账单为准。</p>
    {!rows.length && <p>尚无用量记录</p>}
    {rows.map(r => <label key={key(r)} className="flex flex-wrap items-center justify-between gap-2 border-b border-[hsl(var(--border-soft))] py-2">
      <span className="min-w-0 flex-1 break-all">{r.model}<small className="block">{unitLabels[r.unit]} × {cost(r,1)}</small></span>
      <input className="w-24 rounded border bg-transparent p-2" aria-label={r.model+unitLabels[r.unit]} type="number" min="0" step="any" placeholder="元/单位"
        value={price(r)} onChange={e => {
          const value = e.target.value;
          if (!Number.isFinite(+value) || +value < 0 || +value > 1000000) return;
          setPrices(p => ({...p,[key(r)]:value}));
          try { localStorage.setItem(key(r),value); } catch { setWarning(true); }
        }}/>
      <span className="w-20 text-right">{price(r) ? '¥'+cost(r,+price(r)).toFixed(3) : '未计价'}</span>
    </label>)}
    {warning && <p>浏览器未能保存单价，本次修改仅在当前页面有效。</p>}
  </section>;
}

export default function TaskCenter({ mobile }: {mobile:boolean}) {
  const [tasks,setTasks] = useState<ActiveTask[]>([]);
  const [data,setData] = useState<Overview>();
  const [titles,setTitles] = useState(new Map<string,string>());
  const [refresh,setRefresh] = useState(0);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let previous = '';
    async function tick() {
      try {
        const active = await fetchActiveTasks();
        if (!live) return;
        setTasks(active);
        const signature = 'active:' + active.map(t=>t.id).join(',');
        if (signature !== previous) {
          const [summary,books] = await Promise.all([apiFetch<Overview>('/api/llm/tasks/overview'),listWorks()]);
          if (!live) return;
          setData(summary);
          setTitles(new Map(books.map(b=>[b.id,b.title])));
          previous = signature;
        }
        setError('');
      } catch { if (live) setError('同步失败，当前信息可能已过期，请重试'); }
      finally { if (live) timer = setTimeout(tick,5000); }
    }
    void tick();
    return () => { live = false; clearTimeout(timer); };
  },[refresh]);
  async function cancel(id: string) {
    if (!confirm('停止该书后续生成？已保存的章节会保留。')) return;
    try {
      const r = await apiFetch<{ok:boolean}>('/api/llm/tasks/'+id+'/cancel',{method:'POST'});
      setNotice(r.ok ? '停止请求已提交，将在段间或章间生效' : '该任务已经结束');
      setRefresh(n=>n+1);
    } catch { setNotice('未能确认是否停止，请刷新核对'); }
  }
  const title = (t: ActiveTask | RecentTask) => t.workId && titles.has(t.workId)
    ? <Link className="underline" to={(mobile?'/m':'')+'/work/'+t.workId}>{titles.get(t.workId)}</Link>
    : t.label || '后台生成';
  return <div className="space-y-5 py-4 text-sm">
    <div className="flex justify-between"><strong>后台文本任务 · {tasks.length} 个进行中</strong>
      <button onClick={()=>setRefresh(n=>n+1)}>刷新</button></div>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {tasks.map(t=><div key={t.id} className="flex items-center justify-between gap-2">
      <div>{title(t)}<p>{t.kind === 'novel-chapter' ? phaseLabel(t.phase)+' · '+t.done+'/'+(t.chapterTotal || '—')+' 章 · '+t.progressLen+' 字' : '执行中'}</p></div>
      {t.kind === 'novel-chapter' && <button className="min-h-10 shrink-0" onClick={()=>void cancel(t.id)}>停止</button>}
    </div>)}
    <Trash/>
    <LocalTasks titles={titles} mobile={mobile}/>
    {data && <>
      <details><summary className="cursor-pointer">最近结束的任务（{data.recent.length}）</summary>
        {data.recent.map(t=><div key={t.id} className="my-3 break-words">
          {title(t)} · {t.status === 'failed' ? '失败' : t.note ? '部分完成' : '已完成'} {t.done !== undefined && t.done+' 章'}
          <small className="block">{new Date(t.createdAt).toLocaleString()} {t.note}</small>
        </div>)}
      </details>
      <Costs rows={data.usage}/>
    </>}
  </div>;
}
