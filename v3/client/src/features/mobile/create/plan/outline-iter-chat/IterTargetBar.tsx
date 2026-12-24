/**
 * 大纲迭代聊天的目标章区（自 ../OutlineIterChat.tsx 拆出）：预读取摘要行 + 锁定章提示（可取消）
 * + 未锁定时的章节 chips。无状态展示件，锁定/取消由 OutlineIterChat 落盘。
 */
import { BookOpenCheck, Target } from 'lucide-react';

import type { IterChapterRef } from '../../../../planner/iter-llm';
import type { ChapterMsg } from './iter-chat-helpers';

interface Props {
  /** 预读取书籍资料的顶部摘要行（已读取 N / 读取失败 / 未绑定） */
  briefStat: string;
  locked: { msg: ChapterMsg } | null;
  chapterRefs: readonly IterChapterRef[];
  onPick: (index: number) => void;
  onClear: () => void;
}

export default function IterTargetBar({ briefStat, locked, chapterRefs, onPick, onClear }: Props) {
  return (
    <div className="shrink-0 px-4 pt-3">
      <p className="mb-1 flex items-center gap-1.5 px-3 text-[11px] text-[hsl(var(--fg-muted))]" data-testid="iter-brief-stat">
        <BookOpenCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {briefStat}
      </p>
      {locked ? (
        <p className="rounded-lg bg-[hsl(var(--accent))]/10 px-3 py-1.5 text-xs text-[hsl(var(--accent))]" data-testid="iter-locked">
          <Target className="inline h-3.5 w-3.5 align-[-2px]" aria-hidden /> 目标章：第{locked.msg.chapter!.index}章 {locked.msg.chapter!.title || '未命名'}（点此更换）
          <button type="button" onClick={onClear} className="ml-2 underline">
            取消
          </button>
        </p>
      ) : (
        <p className="px-3 text-xs text-[hsl(var(--fg-muted))]">和助手聊某一章想怎么改——它问清楚后会请你确认生成新版本（旧版本保留）</p>
      )}
      {!locked && chapterRefs.length > 0 && (
        <div className="scrollbar-none mt-2 flex gap-1.5 overflow-x-auto pb-1">
          {chapterRefs.slice(-8).map((c) => (
            <button
              key={c.index}
              type="button"
              onClick={() => onPick(c.index)}
              className="h-7 shrink-0 rounded-full border border-[hsl(var(--border-soft))] px-3 text-xs text-[hsl(var(--fg-muted))]"
            >
              第{c.index}章
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
