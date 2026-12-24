import { dialogWindows } from '@shared/duanju/dialog';
import { useState } from 'react';
import type { DuanjuProject } from '@shared/duanju';
import { deliveryStamp, scriptIssues, visualIssues } from '@shared/duanju/delivery';
import { auditStoryboard } from '@shared/duanju/storyboard-audit';
import { apiFetch } from '../../../../api/client';
import { duanjuFileUrl } from '../../../../api/duanju';
import { useDuanjuStore } from '../../store';

interface Props {
  project: DuanjuProject;
  episodeId: string;
  workId: string;
}

/** 重传视频、改稿或切集后一律不能沿用前一个版本的勾选。 */
export function DeliveryReview(props: Props) {
  const stamp = deliveryStamp(props.project, props.episodeId);
  return <Checklist key={[props.workId,props.episodeId,stamp].join(':')} {...props} stamp={stamp} />;
}

function Checklist({ project, episodeId, workId, stamp }: Props & { stamp: string }) {
  const [checked, setChecked] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const shots = project.shots.filter(s => s.episodeId === episodeId).sort((a,b) => a.index-b.index);
  if (!shots.length) return null;
  const checks = auditStoryboard(project, episodeId);
  const blockers = [...scriptIssues(project), ...visualIssues(project, episodeId),
    ...checks.filter(i => i.severity === 'error').map(i => i.message)];
  const script = project.episodes.find(ep => ep.id === episodeId)?.script || project.script?.text;
  const approved = project.deliveryReviews?.[episodeId] === stamp && !blockers.length;

  async function confirm() {
    if (saving || approved || blockers.length || checked.length !== shots.length) return;
    setSaving(true);
    setError('');
    try {
      const updated = await apiFetch<DuanjuProject>(`/api/works/${workId}/duanju/delivery/${episodeId}`, {
        method: 'POST', body: JSON.stringify({revision:project.revision,shotIds:checked}),
      });
      useDuanjuStore.getState().adopt(workId, updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : '审核未保存，请稍后重试');
    } finally { setSaving(false); }
  }

  return <details className="my-3 min-w-0 rounded-xl border border-[hsl(var(--border-soft))] p-3 text-sm" data-testid="delivery-review">
    <summary className="cursor-pointer font-medium">
      {approved ? '本集已复核' : blockers.length ? `合成前需处理 ${blockers.length} 项` : `逐镜核对成片（${checked.length}/${shots.length}）`}
    </summary>
    <p className="my-2 text-xs leading-5">对照剧本、参考帧和视频。核对角色、服装、画风、站位与上一镜是否连贯，确认动作完成、台词与音效正确。发现问题请在审片页记录，修订后再核对。</p>
    {script && <details><summary className="cursor-pointer">对照剧本原文</summary>
      <p className="whitespace-pre-wrap break-words text-xs leading-5">{script}</p></details>}
    <ul className="my-2 list-disc pl-4 text-xs leading-5 text-[hsl(var(--danger))]">
      {blockers.map((s,i) => <li key={i}>{s}</li>)}
    </ul>
    {checks.filter(i => i.severity === 'warning').map((i,n) => <p key={n} className="text-xs">提示 · {i.message}</p>)}
    {shots.map((shot,index) => {
      const frames = [...(shot.frames ?? [])].sort((a,b)=>a.index-b.index);
      const active = approved || checked.includes(shot.id);
      return <section key={shot.id} className="mt-4 space-y-1 border-t border-[hsl(var(--border-soft))] pt-3 text-xs leading-5">
        <strong>镜 {shot.index} · {shot.durationSec ?? '未标'} 秒</strong>
        {index > 0 && <p>上一镜结束时　{shots[index-1].endState || shots[index-1].actionEnd}</p>}
        {index > 0 && <div className="flex gap-2">
          {[shots[index-1],shot].map((item,i) => {
            const frame = item.frames?.find(f=>f.index === (i ? 1 : 4));
            return <figure key={item.id} className="min-w-0 flex-1">
              <figcaption>{i ? '本镜起幅' : '前镜落幅'} · {item.characterIds.map(id=>project.characters.find(c=>c.id===id)?.name).filter(Boolean).join('、')}</figcaption>
              {frame ? <img loading="lazy" className="max-h-44 w-full object-contain" alt={i?'本镜首帧':'前镜尾帧'} src={duanjuFileUrl(workId,frame.image.path)}/> : '无独立参考帧，请对照视频'}
            </figure>;
          })}
        </div>}
        {dialogWindows(shot.dialog,shot.speaker || '',shot.durationSec ?? 5).map(c=>
          <p key={c.start}>核对口型 {c.start.toFixed(2)}–{c.end.toFixed(2)} 秒 · {c.name || '核对说话人'}　{c.line}</p>)}
        <p>{shot.actionStart} → {shot.actionEnd}</p>
        <p>落幅　{shot.endState || '待补充'}</p>
        <p>{shot.speaker || '对白'}　{shot.dialog || '无'}　声音　{shot.sound || '未标注'}</p>
        {shot.onScreenText && <p>画内文字　{shot.onScreenText}</p>}
        {!frames.length && shot.gridParts?.map((part,i) => <p key={i}>第{i+1}格　{part}</p>)}
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {frames.map(f => <figure key={f.index}>
            <img loading="lazy" src={duanjuFileUrl(workId,f.image.path)} alt={`镜${shot.index} 第${f.index}帧`} className="w-full rounded" />
            <figcaption>{shot.gridParts?.[f.index-1]}</figcaption>
          </figure>)}
        </div>
        {shot.gridImage && <img loading="lazy" alt="四格参考" className="w-full" src={duanjuFileUrl(workId,shot.gridImage.path)} />}
        {shot.finalVideo && <video controls playsInline preload="none" className="max-h-96 w-full rounded" src={duanjuFileUrl(workId,shot.finalVideo.path)} />}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={active} disabled={approved || saving || !shot.finalVideo}
            onChange={() => setChecked(list => list.includes(shot.id) ? list.filter(id => id !== shot.id) : [...list,shot.id])} />
          已逐帧核对镜 {shot.index} 的画面、动作和声音
        </label>
      </section>;
    })}
    {error && <p role="alert">{error}</p>}
    {!approved && <button type="button" className="mt-2 min-h-11 w-full rounded-lg bg-[hsl(var(--accent))] text-[hsl(var(--accent-fg))] disabled:opacity-40"
      disabled={saving || !!blockers.length || checked.length !== shots.length} onClick={()=>void confirm()}>
      {saving ? '保存中…' : '确认本集当前版本'}
    </button>}
  </details>;
}
