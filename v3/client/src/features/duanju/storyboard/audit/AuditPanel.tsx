import type { DuanjuShot } from '@shared/duanju';
import type { StoryboardIssue } from '@shared/duanju/storyboard-audit';

interface Props {
  issues: StoryboardIssue[];
  script?: string;
  shots: DuanjuShot[];
  disabled: boolean;
  insert: (position:number)=>Promise<void>;
}

export function AuditPanel({issues, script, shots, disabled, insert}:Props) {
  const jump = (id:string) => document.getElementById('storyboard-' + id)?.scrollIntoView({block:'start'});
  return (
    <details className="mb-3 rounded-lg border border-[hsl(var(--border-soft))] p-3 text-xs" data-testid="storyboard-audit">
      <summary className="cursor-pointer">
        {issues.length ? '分镜草稿 · ' + issues.length + ' 项待修订，暂不可整集批量生成' : '分镜结构通过 · 展开逐场核对剧情与动作'}
      </summary>
      <p className="my-2">保存后自动复验。逐镜核实剧情、动作与人物状态，场号匹配不能代替人工审阅。补镜保留已有素材。</p>
      <ul className="mb-2 space-y-1 text-[hsl(var(--danger))]">
        {issues.map((issue,i)=><li key={i}>
          {issue.shotId ? <button type="button" className="text-left underline" onClick={()=>jump(issue.shotId!)}>{issue.message}</button> : issue.message}
        </li>)}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words font-sans leading-5">{script}</pre>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          <button disabled={disabled} type="button" className="underline" onClick={()=>void insert(0)}>集首补镜</button>
          {shots.map((s,i)=><div key={s.id} className="border-t py-1">
            <button type="button" className="block w-full text-left" onClick={()=>jump(s.id)}>
              <strong>场{s.scriptScene ?? '未标'} · S{s.index}</strong> {s.actionStart} → {s.actionEnd}
              <span className="block">{s.speaker} {s.dialog}</span>
              <span className="block">{s.sound} {s.onScreenText}</span>
            </button>
            <button disabled={disabled} type="button" className="py-1 underline" onClick={()=>void insert(i+1)}>在本镜后补镜</button>
          </div>)}
        </div>
      </div>
    </details>
  );
}
