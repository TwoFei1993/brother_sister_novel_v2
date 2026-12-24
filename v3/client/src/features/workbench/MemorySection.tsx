/**
 * 自动记忆管理（作品设置抽屉内）：
 * - 人物状态卡：AI 默认每 3 章自动抽取覆盖；作者可手动编辑（= 临时修正，下次自动抽取仍会覆盖）
 * - 伏笔登记：AI 自动抽取 + 人工勾选「已回收」；未回收项注入上下文提醒
 * 独立 PATCH（与主保存按钮解耦），乐观锁失败提示刷新。
 */
import { useState } from 'react';
import {cue} from '@shared/continuity/checks';
import {KnowledgeInbox} from './serial/graph/KnowledgeInbox';
import {BookReport} from './serial/BookReport';
import {PolicyEditor} from './serial/PolicyEditor';
import {Rebuild} from './serial/Rebuild';
import {blankPolicy,policySchema} from '@shared/manuscript/policy';
import { Check } from 'lucide-react';

import { updateWork } from '../../api/works';
import type { Work } from '@shared/work';
import type { Foreshadow } from '../../engine/prompt/novel/memory-extract';

interface MemorySectionProps {
  work: Work;
  onSaved: (work: Work) => void;
}

export default function MemorySection({ work, onSaved }: MemorySectionProps) {
  const [policy,setPolicy]=useState(work.settings.writingPolicy??blankPolicy);
  const [pinned,setPinned]=useState(work.settings.pinnedState??'');
  const dirty=JSON.stringify(policy)!==JSON.stringify(work.settings.writingPolicy??blankPolicy)||pinned!==(work.settings.pinnedState??'');
  const [stateText, setStateText] = useState(work.settings.characterState ?? '');
  const [foreshadows, setForeshadows] = useState(work.settings.foreshadows ?? []);
  const [each,setEach]=useState(work.settings.memoryEveryChapter??false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const unsaved=dirty||stateText!==(work.settings.characterState??'')||each!==!!work.settings.memoryEveryChapter||
    JSON.stringify(foreshadows)!==JSON.stringify(work.settings.foreshadows??[]);
  function sync(next:Work){
    setPolicy(next.settings.writingPolicy??blankPolicy);
    setStateText(next.settings.characterState??'');
    setPinned(next.settings.pinnedState??'');
    setForeshadows(next.settings.foreshadows??[]);
    onSaved(next);
  }

  async function save(nextState: string, nextList: typeof foreshadows): Promise<void> {
    const check=policySchema.safeParse(policy);
    if(!check.success){const key=check.error.issues[0]?.path[0];
      setError(key==='aliases'?'请填写不同的真名和别名，截止章不能早于起始章':key==='knowledge'?'请填写人物、事实和正整数章号，亲历请将告知人留空':key==='voices'?'请填写角色姓名、正整数生效章和至少一项对白特点':key==='links'?'结果章须晚于铺垫章，两个短语须不同且至少两字':key==='relations'?'请填写正整数起始章、不同的两个人物和态度':'请检查姓名、起始章与连写上限');return}
    setSaving(true);
    setError(null);
    try {
      const next = await updateWork(work.id, {
        revision: work.revision,
        settings: { ...work.settings, writingPolicy:check.data,pinnedState:pinned||undefined,memoryEveryChapter:each, characterState: nextState, foreshadows: nextList },
      });
      setPolicy(check.data);
      setStateText(next.settings.characterState ?? '');
      setForeshadows(next.settings.foreshadows ?? []);
      onSaved(next);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  function toggleResolved(id: string): void {
    setForeshadows((list) => list.map((f) => (f.id === id ? { ...f, resolved: !f.resolved } : f)));
  }

  function removeForeshadow(id: string): void {
    setForeshadows((list) => list.filter((f) => f.id !== id));
  }

  const openCount = foreshadows.filter((f) => !f.resolved).length;

  return (
    <section className="border-t border-[hsl(var(--border-soft))] pt-4" data-testid="memory-section">
      <p className="mb-1 text-sm font-medium">自动记忆（人物状态 + 伏笔）</p>
      <p className="mb-3 text-xs text-[hsl(var(--fg-muted))]">
        默认每 3 章更新人物状态与伏笔。上次未成功时，下次最多补读最近 12 章的摘录。人物状态可能随抽取更新。
      </p>

      <BookReport work={work}/>
      <KnowledgeInbox work={work} dirty={unsaved} busy={saving} lock={setSaving} saved={sync}/>
      <fieldset className="min-w-0" disabled={saving}>
      <label className="mb-2 flex gap-2 text-sm"><input type="checkbox" checked={!!policy.graphExtract}
        onChange={e=>setPolicy({...policy,graphExtract:e.target.checked})}/>
        自动抽取剧情知识（随记忆抽取）</label>
      <p className="text-xs">保存后生效。开启时，身份、认知、跨章因果和新伏笔需逐条确认。人物状态仍自动更新。沿用记忆调用，可能增加输入与输出费用。需要逐章更新时，同时勾选下方「每章抽取记忆」。</p>
      <PolicyEditor hints={foreshadows} value={policy} change={setPolicy}/>
      <label className="block text-xs">固定设定（续写时保留）
        <textarea className="block w-full rounded border bg-transparent p-2" value={pinned} onChange={e=>setPinned(e.target.value)}/>
      </label>
      {/* 重建进行中把上面的记忆设置整块锁住：重建要几分钟到几十分钟，期间改的设置会在收尾同步时被冲掉 */}
      <Rebuild work={work} dirty={unsaved||saving} saved={sync} lock={setSaving}/>
      <p className="mb-2 text-xs" data-testid="memory-checkpoint">
        {work.memoryHistory?.length?'最近一次抽取记录到第 '+work.memoryHistory.at(-1)!.chapter+' 章，改稿后仅使用版本匹配的记录。':'暂无自动抽取记录。'}
      </p>
      <label className="mb-3 flex gap-2 text-sm"><input type="checkbox" checked={each} onChange={e=>setEach(e.target.checked)}/>
        每章抽取记忆（新章通过后调用模型，增加费用）</label>
      <button type="button" className="mb-3 rounded border p-2 text-xs" onClick={()=>{
        const desc=prompt('伏笔内容')?.trim();
        if(!desc) return;
        const plantedAt=Number(prompt('埋设章号',String(work.stats?.chapterCount||1)));
        if(!Number.isSafeInteger(plantedAt)||plantedAt<1) return;
        setForeshadows(list=>[...list,{id:'manual-'+Date.now(),desc,plantedAt}]);
      }}>登记伏笔</button>
      {!!work.memoryHistory?.length && <details className="mb-3 text-xs leading-6">
        <summary className="cursor-pointer">人物与事件记录（最近 {work.memoryHistory.length} 次抽取）</summary>
        {[...work.memoryHistory].reverse().map(m => <article key={m.fingerprint} className="my-2 border-l pl-3">
          <strong>截至第 {m.chapter} 章</strong>
          <p>{m.event}</p>
          <p className="whitespace-pre-wrap">{m.characterState}</p>
        </article>)}
      </details>}
      <label htmlFor="character-state" className="mb-1 block text-xs text-[hsl(var(--fg-muted))]">
        人物状态卡
      </label>
      <textarea
        id="character-state"
        value={stateText}
        onChange={(e) => setStateText(e.target.value)}
        rows={4}
        data-testid="character-state"
        placeholder="尚未抽取。可填写位置、伤势、物品和人物知情范围。"
        className="mb-3 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] p-3 text-sm outline-none focus:border-[hsl(var(--accent))]"
      />

      {foreshadows.length > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs text-[hsl(var(--fg-muted))]">
            伏笔登记（未回收 {openCount} 条——已注入生成提醒）
          </p>
          <ul className="space-y-1" data-testid="foreshadow-list">
            {foreshadows.map((f: Foreshadow & { resolved?: boolean }) => (
              <li key={f.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-[hsl(var(--bg))]">
                <input
                  type="checkbox"
                  checked={f.resolved ?? false}
                  onChange={() => toggleResolved(f.id)}
                  aria-label={`标记已回收：${f.desc}`}
                  title={f.resolved ? '已回收（点击撤销）' : '标记为已回收'}
                  className="mt-0.5"
                />
                <span
                  className={`min-w-0 flex-1 text-sm ${f.resolved ? 'text-[hsl(var(--fg-muted))] line-through' : ''}`}
                >
                  {f.desc}
                  <span className="ml-2 whitespace-nowrap text-xs text-[hsl(var(--fg-muted))]">第{f.plantedAt}章埋</span>
                  {!f.resolved && <label className="block text-xs">计划回收章
                    <input className="ml-1 w-20 rounded border bg-transparent p-1" type="number" min={f.plantedAt}
                      value={f.dueAt??''} onChange={e=>{
                        const dueAt=Number(e.target.value)||undefined;
                        setForeshadows(list=>list.map(item=>item.id===f.id?{...item,dueAt}:item));
                      }}/>
                    <span className="ml-2">{cue(f.dueAt,(work.stats?.chapterCount??0)+1)}</span>
                  </label>}
                </span>
                <button
                  type="button"
                  onClick={() => removeForeshadow(f.id)}
                  aria-label={`删除伏笔：${f.desc}`}
                  className="shrink-0 rounded px-1 text-xs text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--fg))]"
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p className="mb-2 rounded-lg bg-[hsl(var(--danger))]/10 p-2 text-xs text-[hsl(var(--danger))]" data-testid="memory-error">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => void save(stateText, foreshadows)}
        disabled={saving||foreshadows.some(f=>f.dueAt!==undefined && (f.dueAt<f.plantedAt||!Number.isSafeInteger(f.dueAt)))}
        data-testid="memory-save"
        className="min-h-[36px] w-full rounded-lg border border-[hsl(var(--border-soft))] text-sm transition-colors hover:border-[hsl(var(--accent))] disabled:opacity-40"
      >
        {saving ? (
          '保存中…'
        ) : savedFlash ? (
          <span className="inline-flex items-center gap-1">
            <Check className="h-4 w-4" aria-hidden />
            已保存
          </span>
        ) : (
          '保存记忆'
        )}
      </button>
      </fieldset>
    </section>
  );
}
