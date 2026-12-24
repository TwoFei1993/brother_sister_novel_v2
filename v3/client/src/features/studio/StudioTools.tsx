import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createWork } from '../../api/works';
import NewWorkDialog from '../bookshelf/NewWorkDialog';
import TaskCenter from './TaskCenter';

export default function StudioTools({mobile=false}:{mobile?:boolean}) {
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab,setTab] = useState<'start'|'tasks'|'chat'>();
  const [title,setTitle] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  function show(next:'start'|'tasks') {
    setTab(next);
    setError('');
    dialog.current?.showModal();
  }
  async function start() {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const work = await createWork({title:title.trim(), genre:'hunhe', mode:'novel'});
      navigate((mobile ? '/m' : '') + '/work/' + work.id);
    } catch(e) { setError(e instanceof Error ? e.message : '创建失败'); }
    finally { setBusy(false); }
  }
  return <div className="mx-auto mb-2 flex max-w-6xl flex-wrap items-center gap-x-4 px-1 text-sm sm:px-4">
    <button className="min-h-10 font-medium text-[hsl(var(--accent))]" onClick={()=>show('start')}>快速开书</button>
    <button className="min-h-10" onClick={()=>show('tasks')}>任务与费用</button>
    {mobile ? <button onClick={()=>setTab('chat')}>新建对话</button> :
      <><Link to="/m/read">阅读书架</Link><Link to="/m/community">沟通</Link></>}
    {tab === 'chat' && <NewWorkDialog initialMode="chat" onClose={()=>setTab(undefined)}/>}
    <dialog ref={dialog} onClose={()=>setTab(undefined)} onCancel={e=>{if(busy)e.preventDefault()}}
      className="m-auto max-h-[85dvh] w-[min(92vw,38rem)] overflow-auto rounded-2xl bg-[hsl(var(--surface))] p-5 text-[hsl(var(--fg))] backdrop:bg-black/50">
      <header className="flex items-center justify-between"><h2 className="text-lg font-bold">{tab==='tasks'?'任务与费用':'快速开书'}</h2>
        <button className="min-h-10" disabled={busy} onClick={()=>dialog.current?.close()}>关闭</button></header>
      {tab === 'tasks' && <TaskCenter mobile={mobile}/>}
      {tab === 'start' && <form className="space-y-4 py-3" onSubmit={e=>{e.preventDefault();void start();}}>
        <p>只填书名，先建一本混合题材的小说。建好后可手写、输入剧情方向或按大纲写作。建书本身不调用模型。</p>
        <input aria-label="快速开书书名" placeholder="输入书名" maxLength={60} className="w-full rounded-lg border bg-transparent p-3" value={title} onChange={e=>setTitle(e.target.value)}/>
        {error && <p role="alert">{error}</p>}
        <button className="w-full rounded-lg bg-[hsl(var(--accent))] p-3 text-[hsl(var(--accent-fg))] disabled:opacity-40" disabled={!title.trim()||busy}>创建小说</button>
        <div className="flex justify-between"><Link to="/planner">只有想法，先聊策划</Link><Link to="/wizard">已有大纲，导入资料</Link></div>
      </form>}
    </dialog>
  </div>;
}
