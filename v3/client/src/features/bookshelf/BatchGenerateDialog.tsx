/** 两端共用。只重试未确认提交的作品，通道实测需要用户主动勾选。 */
import { useEffect, useState } from 'react';

import type { WorkSummary } from '../../api/works';
import { ApiError } from '../../api/client';
import { novelTaskSlotKey } from '../../hooks/useNovelTask';
import { submitNovelChapter, taskPrefsOf } from '../../lib/llmTask';
import { useSettingsStore } from '../../stores/settings';

import { getSecretsMask, testLlm } from '../settings/api';
import { describeLlmCode } from '../settings/types';

interface BatchGenerateDialogProps {
  works: WorkSummary[];
  onClose: () => void;
}

/** 章数上限（弹窗语义「补更几章」，远小于单任务硬上限 50） */
const CHAPTERS_MAX = 10;
const PARALLEL_MAX = 4;
/** 汇总展示时长：到时自动关闭（「知道了」可立即关） */
const SUMMARY_AUTO_CLOSE_MS = 2200;

function clampInt(v: number, max: number): number {
  return Math.max(1, Math.min(max, Number.isFinite(v) ? Math.trunc(v) : 1));
}

export default function BatchGenerateDialog({ works, onClose }: BatchGenerateDialogProps) {
  const [chapters, setChapters] = useState(1);
  const [parallel, setParallel] = useState(2);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<{ submitted: number; skipped: number; failed: WorkSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [probe, setProbe] = useState(false);
  const [detail, setDetail] = useState('');
  const success = summary?.failed.length === 0;
  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(onClose, SUMMARY_AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [success, onClose]);

  async function submit(): Promise<void> {
    const pending = summary?.failed ?? works;
    if (submitting || pending.length === 0) return;
    setSubmitting(true);
    setError(null);
    const prefs = taskPrefsOf(useSettingsStore.getState().llmPrefs);
    try {
      if (!prefs.model.trim()) throw new Error('请先在设置中选择模型');
      const mask = await getSecretsMask();
      if (!mask[prefs.source]) throw new Error(`请先在设置中配置 ${prefs.source} 密钥`);
      if (probe) {
        const result = await testLlm(prefs.source, prefs.model);
        if (!result.ok) throw new Error(describeLlmCode(result.code));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '通道检查失败，请重试');
      setSubmitting(false);
      return;
    }
    let submitted = summary?.submitted ?? 0;
    let skipped = summary?.skipped ?? 0;
    const failed: WorkSummary[] = [];
    for (const w of pending) {
      try {
        const taskId = await submitNovelChapter({
          kind: 'novel-chapter',
          workId: w.id,
          prefs,
          mode: 'chapter',
          directive: '',
          chapters,
          outline: false,
          parallel,
        });
        // 书页恢复锚点（缝①）：useNovelTask mount 恢复只认 novel-gen-${workId}——
        // 批量发起的书打开书页才能认领轮询、看到回流与停止入口（与书页提交同款）
        try {
          localStorage.setItem(novelTaskSlotKey(w.id), taskId);
        } catch {
          /* 隐私模式静默——仅影响刷新恢复 */
        }
        submitted += 1;
      } catch (err) {
        // 409 GEN_BUSY：该书已有任务进行中 → 跳过计数，不中断其余书
        if (err instanceof ApiError && err.status === 409) skipped += 1;
        else {
          failed.push(w);
          if (failed.length === 1) setDetail(err instanceof Error ? err.message : '请求失败');
        }
      }
    }
    setSubmitting(false);
    setSummary({ submitted, skipped, failed });

  }

  const inputCls =
    'h-11 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm text-[hsl(var(--fg))] outline-none focus:border-[hsl(var(--accent))]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
      onClick={submitting ? undefined : onClose}
      role="presentation"
    >
      <form
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
        role="dialog"
        aria-modal="true"
        aria-label="批量同步生成"
        data-testid="batch-generate-dialog"
        onClick={(e) => e.stopPropagation()}
        className="safe-bottom max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-6 shadow-2xl"
      >
        <h2 className="mb-1.5 text-lg font-semibold">批量同步生成</h2>
        <p className="mb-4 text-xs text-[hsl(var(--fg-muted))]">
          为所选 {works.length} 本小说各发起 {chapters} 章后台任务——切出页面后 server 继续生成，卡片徽标实时显示进度
        </p>

        {/* 所选书目 */}
        <div className="mb-4 flex flex-wrap gap-1.5">
          {works.map((w) => (
            <span
              key={w.id}
              className="max-w-full truncate rounded-md bg-[hsl(var(--bg))] px-2 py-1 text-xs text-[hsl(var(--fg))] ring-1 ring-[hsl(var(--border-soft))]"
            >
              {w.title}
            </span>
          ))}
        </div>

        {summary ? (
          <div
            data-testid="batch-summary"
            className="mb-4 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-4 py-3 text-sm"
          >
            <p>
              已发起 {summary.submitted} 本
              {summary.skipped > 0 ? `，${summary.skipped} 本跳过（已有任务进行中）` : ''}
            </p>
            {summary.failed.length > 0 && (
              <>
                <p className="mt-1 break-words text-[hsl(var(--danger))]">
                  {summary.failed.length} 本提交失败（{summary.failed.map(w => w.title).join('、')}）。{detail}
                </p>
                <p className="mt-2 text-xs">网络中断时任务可能已经开始，请核对进度后再重试。</p>
                <button type="button" disabled={submitting} data-testid="batch-retry" className="mt-2 h-11 w-full rounded-lg border" onClick={() => void submit()}>
                  {submitting ? '重试中…' : '仅重试失败的作品'}
                </button>
              </>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="mt-3 h-10 w-full rounded-lg bg-[hsl(var(--accent))] text-sm font-medium text-[hsl(var(--accent-fg))] transition-opacity hover:opacity-90"
            >
              知道了
            </button>
          </div>
        ) : (
          <>
            {/* 每本书章数 */}
            <label className="mb-4 block">
              <span className="mb-1.5 block text-sm text-[hsl(var(--fg-muted))]">每本书章数（1-10）</span>
              <input
                type="number"
                disabled={submitting}
                min={1}
                max={CHAPTERS_MAX}
                value={chapters}
                onChange={(e) => setChapters(clampInt(Number(e.target.value), CHAPTERS_MAX))}
                data-testid="batch-chapters-input"
                aria-label="每本书生成章数"
                className={inputCls}
              />
            </label>

            {/* 并发数 */}
            <label className="mb-4 block">
              <span className="mb-1.5 block text-sm text-[hsl(var(--fg-muted))]">并发数（1-4）</span>
              <input
                type="number"
                disabled={submitting}
                min={1}
                max={PARALLEL_MAX}
                value={parallel}
                onChange={(e) => setParallel(clampInt(Number(e.target.value), PARALLEL_MAX))}
                data-testid="batch-parallel-input"
                aria-label="同时生成的任务数"
                className={inputCls}
              />
              <span className="mt-1 block text-xs text-[hsl(var(--fg-muted))]">
                多本书同时在后台排队生成，server 默认并发 2 超出排队的部分依次等待
              </span>
            </label>

            <label className="mb-3 flex items-center gap-2 text-xs">
              <input type="checkbox" data-testid="batch-probe" disabled={submitting} checked={probe} onChange={e => setProbe(e.target.checked)} />
              提交前实测模型连接（额外请求一次，可能计费）
            </label>
          </>
        )}
        {error && <p role="alert" className="mb-3 text-sm text-[hsl(var(--danger))]">{error}</p>}

        {!summary && (
          <div className="flex justify-end gap-3">
            <button
              type="button"
              data-testid="batch-cancel"
              onClick={onClose}
              disabled={submitting}
              className="h-11 rounded-lg px-5 text-sm text-[hsl(var(--fg-muted))] transition-colors hover:text-[hsl(var(--fg))] disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="batch-submit"
              disabled={submitting || works.length === 0}
              className="h-11 rounded-lg bg-[hsl(var(--accent))] px-6 text-sm font-medium text-[hsl(var(--accent-fg))] transition-opacity disabled:opacity-40"
            >
              {submitting ? '发起中…' : `开始生成（${works.length} 本）`}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
