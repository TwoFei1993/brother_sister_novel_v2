import { loadFullBook } from './allChapters';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { conversionLimit, splitVolumes, scriptText } from '@shared/hooks/adaptation';
import type { Message } from '@shared/message';
import { apiFetch } from '../../api/client';

type Chapter = Message & { chapter: NonNullable<Message['chapter']> };

export default function AdaptNovel({ id, chapters, mobile = false }: { id: string; chapters: Chapter[]; mobile?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inherit, setInherit] = useState(true);
  const [auto, setAuto] = useState(false);
  const [bounds, setBounds] = useState<[number, number] | null>(null);
  const [open, setOpen] = useState(false);
  const rows = open ? chapters.filter(c => c.content.trim()).map(c => ({
    index: c.chapter.index, title: c.chapter.title, content: c.content,
  })).sort((a,b) => a.index-b.index) : [];
  const parts = splitVolumes(rows);
  const [first,last] = bounds ?? [rows[0]?.index, parts[0]?.at(-1)?.index ?? 0];
  const selected = rows.filter(c => c.index >= first && c.index <= last);
  const length = scriptText(selected).length;
  async function submit() {
    setBusy(true);
    setError('');
    try {
      const r = await apiFetch<{work:{id:string}; missing?: string[]}>(`/api/works/${id}/convert-to-duanju`, {
        method:'POST', body:JSON.stringify({first,last,inherit}),
      });
      if (r.missing?.length) alert(`有 ${r.missing.length} 份资料缺失或无效，请在资产库核对后补充。`);
      if (auto) {
        try { sessionStorage.setItem('duanju-auto-breakdown-' + r.work.id, '1'); }
        catch { alert('短剧已创建，请在剧本页手动拆解。'); }
      }
      navigate((mobile ? '/m' : '') + '/work/' + r.work.id);
    } catch(e) { setError(e instanceof Error ? e.message : '转换失败'); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" data-testid={mobile ? 'mobile-convert-btn' : undefined}
      className="min-h-10 shrink-0 px-2 text-xs text-[hsl(var(--accent))]"
      disabled={busy} onClick={async () => { setBusy(true); const ok = await loadFullBook(id); setBusy(false); if (!ok) return; setOpen(true); setBounds(null); setError(''); dialog.current?.showModal(); }}>🎬 转短剧</button>
    <dialog ref={dialog} onCancel={e => { if (busy) e.preventDefault(); }} onClose={() => setOpen(false)}
      className="m-auto w-[min(92vw,30rem)] space-y-4 rounded-xl bg-[hsl(var(--surface))] p-5 text-sm text-[hsl(var(--fg))] backdrop:bg-black/50">
      <h2 className="text-lg font-semibold">选择改编范围</h2>
      <p>按章创建独立短剧，保留原书。分卷时附上前一章末尾供衔接，每次最多 10 万字符。</p>
      {parts.length > 1 && <div className="flex flex-wrap gap-2">{parts.map((part,i) =>
        <button key={i} className="rounded border p-2" onClick={() => setBounds([part[0].index,part[part.length-1].index])}>
          第 {part[0].index}–{part.at(-1)?.index} 章</button>)}</div>}
      <div className="flex gap-3">{[first,last].map((value,i) => <label key={i} className="min-w-0 flex-1">
        {i ? '结束章' : '起始章'}
        <select className="mt-1 block w-full rounded border bg-transparent p-2" value={value ?? ''}
          onChange={e => setBounds(i ? [first,+e.target.value] : [+e.target.value,last])}>
          {rows.map(c => <option key={c.index} value={c.index}>{c.index} {c.title}</option>)}
        </select></label>)}</div>
      <p>{selected.length} 章 · {length} 字符 {length > conversionLimit ? '超出限制，请缩小范围或拆分长章' : ''}</p>
      <label className="block"><input type="checkbox" checked={inherit} onChange={e => setInherit(e.target.checked)}/> 复制角色、道具及本卷相关设定摘要</label>
      <label className="block"><input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)}/> 进入后自动拆解并生成分镜（可能计费）</label>
      {error && <p role="alert">{error}</p>}
      <footer className="flex justify-end gap-4">
        <button disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button className="rounded-lg bg-[hsl(var(--accent))] px-4 py-3 text-[hsl(var(--accent-fg))] disabled:opacity-40"
          disabled={busy || !length || length > conversionLimit} onClick={() => void submit()}>{busy ? '创建中…' : '创建短剧'}</button>
      </footer>
    </dialog>
  </>;
}
