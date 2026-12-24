import { useState } from 'react';
import type { Work } from '@shared/work';
import { listCharacters, listWorldbooks, type LibraryAssetRef } from '../../api/library';
import { updateWork } from '../../api/works';

type Kind = 'character' | 'worldbook';
interface Gap { kind: Kind; id: string; options: LibraryAssetRef[] }
const key = (kind:Kind) => kind === 'character' ? 'characterIds' : 'worldbookIds';

export default function RepairBindings({work,onSaved}:{work:Work;onSaved:(work:Work)=>void}) {
  const [gaps,setGaps] = useState<Gap[]>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const signature = JSON.stringify([work.id,work.characterIds,work.worldbookIds,work.bindings]);
  const [scanned,setScanned] = useState<string>();
  async function scan() {
    setBusy(true);
    setError('');
    try {
      const [character,worldbook] = await Promise.all([listCharacters(),listWorldbooks()]);
      const result: Gap[] = [];
      for (const kind of ['character','worldbook'] as const) {
        const assets = kind === 'character' ? character : worldbook;
        const ids = new Set([...work[key(kind)],...(work.bindings ?? []).filter(b=>b.kind===kind).map(b=>b.assetId)]);
        for (const id of ids) if (!assets.some(a=>a.id===id)) {
          result.push({kind,id,options:assets.filter(a=>!ids.has(a.id))});
        }
      }
      setScanned(signature);
      setGaps(result);
    } catch { setError('无法读取资料库，请重试'); }
    finally { setBusy(false); }
  }
  async function replace(gap:Gap,to:string) {
    const target = gap.options.find(a=>a.id===to);
    if (!target || !confirm('仅在本书中将缺失引用 '+gap.id+' 改绑到「'+target.name+'」？原始资料不会被恢复。')) return;
    setBusy(true);
    setError('');
    try {
      const field = key(gap.kind);
      const next = await updateWork(work.id,{
        revision:work.revision,
        [field]:work[field].map(id=>id===gap.id ? target.id : id),
        bindings:work.bindings?.map(b=>b.kind===gap.kind && b.assetId===gap.id ? {...b,assetId:target.id}: b),
      });
      onSaved(next);
      setGaps(undefined);
    } catch(e) { setError(e instanceof Error ? e.message : '未能保存，请刷新核对'); }
    finally { setBusy(false); }
  }
  return <section className="my-2 text-sm">
    <button type="button" className="min-h-10 underline" disabled={busy} onClick={()=>void scan()}>检查角色卡和世界书引用</button>
    {error && <p role="alert">{error}</p>}
    {scanned===signature && gaps && <div className="space-y-2">
      <p>{gaps.length ? '缺失 '+gaps.length+' 项。优先从备份找回原件，确认资料无误后也可手动改绑。' : '未发现缺失引用'}</p>
      {gaps.map(g=><label className="block break-all" key={g.kind+g.id}>
        {g.kind==='character'?'角色卡':'世界书'} · {g.id}
        <select disabled={busy} className="mt-1 w-full rounded border bg-transparent p-2" value="" onChange={e=>void replace(g,e.target.value)}>
          <option value="">选择替代资料</option>
          {g.options.map(o=><option key={o.id} value={o.id}>{o.name} · {o.id.slice(0,8)}</option>)}
        </select>
      </label>)}
    </div>}
  </section>;
}
