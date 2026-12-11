/**
 * 审片分区（2026-12-11 审片页）：整集成片 + 单镜成品的审片入口与意见清单。
 * 桌面与手机共用（DuanjuWorkbench 三端一套）；意见 API 返回最新 project 走 store.adopt。
 */
import { useState } from 'react';

import { addReviewNote, deleteReviewNote, updateReviewNote } from '../../../../api/duanjuReview';
import { useDuanjuStore } from '../../store';
import ReviewPlayer, { type ReviewTarget } from './ReviewPlayer';
import type { ReviewNote } from '@shared/duanju';

export default function ReviewPane({ workId }: { workId: string }) {
  const project = useDuanjuStore((s) => s.project);
  const [active, setActive] = useState<ReviewTarget | null>(null);

  if (!project) return <p className="py-16 text-center text-sm text-[hsl(var(--fg-muted))]">加载中…</p>;

  // readJson 不跑 zod：旧数据 reviewNotes 可能缺字段（shared/duanju/review.ts 注释）
  const notes: ReviewNote[] = project.reviewNotes ?? [];
  const notesFor = (t: ReviewTarget): ReviewNote[] => notes.filter((n) => n.targetType === t.targetType && n.targetId === t.targetId);
  const openCount = (t: ReviewTarget): number => notesFor(t).filter((n) => n.status === 'open').length;

  const episodes = [...project.episodes].sort((a, b) => a.index - b.index);
  const shotTargets = project.shots
    .filter((s) => s.finalVideo)
    .sort((a, b) => a.index - b.index)
    .map((s) => {
      const ep = project.episodes.find((e) => e.id === s.episodeId);
      return {
        targetType: 'shot' as const,
        targetId: s.id,
        title: `${ep ? `第 ${ep.index} 集` : '未分组'} · 镜 ${s.index}${s.dialog.trim() ? ` ·「${s.dialog.trim().slice(0, 8)}…」` : ''}`,
        path: s.finalVideo!.path,
      };
    });

  return (
    <div className="mx-auto max-w-3xl px-3 py-4" data-testid="review-pane">
      <p className="mb-3 text-xs text-[hsl(var(--fg-muted))]">
        逐帧走片，停在问题帧记意见（自动带时间戳+帧号）；修完一版把意见标「已修」，全部通过即定稿。
      </p>

      <section className="mb-5">
        <h2 className="mb-2 text-sm font-semibold">整集成片</h2>
        {episodes.filter((e) => e.mergedVideo).length === 0 ? (
          <p className="text-xs text-[hsl(var(--fg-muted))]">还没有整集成片——先到「出图/导出」合成。</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {episodes
              .filter((e) => e.mergedVideo)
              .map((e) => {
                const t: ReviewTarget = { targetType: 'episode', targetId: e.id, title: `第 ${e.index} 集 · 整集成片`, path: e.mergedVideo!.path };
                const n = openCount(t);
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => setActive(t)}
                      className="flex h-11 w-full items-center gap-2 rounded-lg border border-[hsl(var(--border-soft))] px-3 text-sm hover:bg-[hsl(var(--bg))]"
                      data-testid={`review-episode-${e.id}`}
                    >
                      <span className="flex-1 text-left">▶ {t.title}</span>
                      {n > 0 && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-600 dark:text-amber-400">{n} 待修</span>}
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
      </section>

      <section className="mb-5">
        <h2 className="mb-2 text-sm font-semibold">单镜成品</h2>
        {shotTargets.length === 0 ? (
          <p className="text-xs text-[hsl(var(--fg-muted))]">还没有镜头成品——先逐镜生成或上传。</p>
        ) : (
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {shotTargets.map((t) => {
              const n = openCount(t);
              return (
                <li key={t.targetId}>
                  <button
                    type="button"
                    onClick={() => setActive(t)}
                    className="flex h-11 w-full items-center gap-2 rounded-lg border border-[hsl(var(--border-soft))] px-3 text-sm hover:bg-[hsl(var(--bg))]"
                    data-testid={`review-shot-${t.targetId}`}
                  >
                    <span className="min-w-0 flex-1 truncate text-left">▶ {t.title}</span>
                    {n > 0 && <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-600 dark:text-amber-400">{n}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {active && (
        <ReviewPlayer
          workId={workId}
          target={active}
          notes={notesFor(active)}
          onAdd={async (d) => {
            const { project: next } = await addReviewNote(workId, { targetType: active.targetType, targetId: active.targetId, ...d });
            useDuanjuStore.getState().adopt(workId, next);
          }}
          onToggleStatus={(note) => {
            void updateReviewNote(workId, note.id, { status: note.status === 'open' ? 'fixed' : 'open' }).then(({ project: next }) => {
              useDuanjuStore.getState().adopt(workId, next);
            });
          }}
          onDelete={(note) => {
            void deleteReviewNote(workId, note.id).then(({ project: next }) => {
              useDuanjuStore.getState().adopt(workId, next);
            });
          }}
          onClose={() => setActive(null)}
        />
      )}
    </div>
  );
}
