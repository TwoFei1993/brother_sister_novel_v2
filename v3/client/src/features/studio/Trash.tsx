import { useState } from 'react';
import { apiFetch } from '../../api/client';
import { purgeTrashEntry, type TrashEntry } from '../../api/works';

type Deleted = TrashEntry;
export default function Trash(){
  const [items,setItems]=useState<Deleted[]>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function refresh(item?:Deleted){
    if(busy) return;
    setBusy(true);setError('');
    try{
      if(item){
        await apiFetch('/api/trash/'+item.id+'/'+item.snapshot,{method:'POST'});
        location.reload();
        return;
      }
      setItems(await apiFetch<Deleted[]>('/api/trash'));
    }catch(e){setError(e instanceof Error?e.message:'无法访问回收站');}
    finally{setBusy(false);}
  }
  /** 彻底删除：二次确认（不可恢复）→ DELETE 该快照 → 从列表移除；失败保留条目并提示 */
  async function purge(item:Deleted){
    if(busy) return;
    if(!confirm(`彻底删除《${item.title}》？删除后无法恢复，正文与所有版本会一并清除。`)) return;
    setBusy(true);setError('');
    try{
      await purgeTrashEntry(item.id,item.snapshot);
      setItems(list=>list?.filter(x=>x.snapshot!==item.snapshot));
    }catch(e){setError(e instanceof Error?e.message:'彻底删除失败，请重试');}
    finally{setBusy(false);}
  }
  return <details onToggle={e=>{if(e.currentTarget.open) void refresh();}}>
    <summary className="cursor-pointer">作品回收站</summary>
    <p className="py-2 text-xs">恢复作品目录并刷新页面。共享角色卡和世界书沿用当前资料。</p>
    {items?.length===0 && <p>暂无已删除作品</p>}
    {items?.map(item=><div key={item.snapshot} className="flex items-center gap-2 border-b py-2">
      <span className="min-w-0 flex-1 break-all">{item.title}
        <small className="block">{new Date(Number(item.snapshot.split('-')[0])).toLocaleString()}</small>
        {item.corrupt && <small className="block text-[hsl(var(--danger))]">快照已损坏，无法恢复，只能彻底删除</small>}</span>
      {/* 损坏的快照不提供恢复（服务端也会拒绝），免得点了只看到一句报错 */}
      {!item.corrupt && <button type="button" className="rounded border p-2" disabled={busy} onClick={()=>void refresh(item)}>恢复作品</button>}
      <button type="button" data-testid="trash-purge" className="rounded border p-2 text-[hsl(var(--danger))]" disabled={busy} onClick={()=>void purge(item)}>彻底删除</button>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </details>;
}
