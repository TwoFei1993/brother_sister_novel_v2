import { Link } from 'react-router-dom';
import { readCheckpoint } from '../duanju/lib/pipeline/checkpoint';
import { STEP_LABELS, usePipelineStore } from '../duanju/lib/pipeline/stores';

function videoKeys() {
  try { return Object.keys(localStorage).filter(k=>k.startsWith('v3-local-video-task-')); }
  catch { return []; }
}

export default function LocalTasks({ titles, mobile }: { titles:Map<string,string>; mobile:boolean }) {
  const runs = usePipelineStore(s=>s.runs);
  const keys = videoKeys();
  const rows = [...titles].flatMap(([id,title]) => {
    const run = runs[id];
    const cp = readCheckpoint(id);
    const count = keys.filter(k=>k.startsWith('v3-local-video-task-'+id+'-')).length;
    if (!count && !cp && (!run || run.status==='done' || run.status==='stopped')) return [];
    const pending = run?.status==='running' ? run.label || STEP_LABELS[run.step] :
      cp ? (cp.paused?'待审核':'待恢复') + ' · ' + STEP_LABELS[cp.step] : run?.message;
    return [<li key={id} className="my-2 flex flex-wrap items-center gap-2">
      <Link className="underline" to={(mobile?'/m':'')+'/work/'+id}>{title}</Link>
      {pending && <span>{pending}</span>}
      {count>0 && <span>{count} 个本机视频任务待核对</span>}
      {run?.status==='running' && <button className="min-h-10" onClick={async()=>{
        if (confirm('当前步骤完成后停止后续制作？')) (await import('../duanju/lib/pipeline/runner')).stopPipeline(id);
      }}>停止后续步骤</button>}
    </li>];
  });
  return rows.length ? <section><strong>本机短剧任务</strong><ul>{rows}</ul>
    <p className="text-xs">打开作品可能继续未完成的拆解并产生费用。视频记录以本地引擎的实际队列为准。</p>
  </section> : null;
}
