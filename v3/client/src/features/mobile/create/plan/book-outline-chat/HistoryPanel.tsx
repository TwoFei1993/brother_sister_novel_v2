/**
 * 全书策划对话的历史抽屉（自 ../BookOutlineChat.tsx 拆出）：会话存档区（「新对话」存下的旧会话，可切换恢复）
 * + 应用记录区（策划案版本快照，可回滚资料）。无状态展示件，恢复/回滚由 BookOutlineChat 执行。
 */
import type { AppliedVersion, BookChatState } from '../../../../planner/book-planner';

interface Props {
  archived: BookChatState[];
  history: AppliedVersion[];
  onRestore: (index: number) => void;
  onRollback: (v: AppliedVersion) => void;
}

export default function HistoryPanel({ archived, history, onRestore, onRollback }: Props) {
  return (
    <div className="mt-1.5 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-2" data-testid="book-outline-hist-panel">
      {/* 会话存档区（🆕 新对话的旧会话，可切换恢复） */}
      <p className="px-1 text-[11px] font-medium text-[hsl(var(--fg))]">会话存档</p>
      {archived.length === 0 ? (
        <p className="px-1 pb-1 text-[11px] text-[hsl(var(--fg-muted))]">暂无——点「新对话」后旧对话自动存到这里</p>
      ) : (
        archived
          .map((a, i) => (
            <div key={i} className="flex items-center gap-2 px-1 py-1 text-[11px]">
              <span className="min-w-0 flex-1 truncate text-[hsl(var(--fg-muted))]">
                {a.turns.filter((t) => t.role === 'user').length} 轮对话
                {a.proposal ? ` · 有策划案《${a.proposal.title}》` : ''}
              </span>
              <button
                type="button"
                onClick={() => onRestore(i)}
                data-testid={`arch-restore-${i}`}
                className="shrink-0 rounded-md border border-[hsl(var(--border-soft))] px-2 py-0.5 text-[hsl(var(--accent))]"
              >
                切换到此对话
              </button>
            </div>
          ))
          .reverse()
      )}
      {/* 应用记录区（策划案版本快照，可回滚资料） */}
      <p className="mt-1.5 px-1 text-[11px] font-medium text-[hsl(var(--fg))]">应用记录（资料版本）</p>
      {history.length === 0 ? (
        <p className="px-1 text-[11px] text-[hsl(var(--fg-muted))]">还没有应用记录——确认策划案后这里会存档每个版本</p>
      ) : (
        history
          .slice()
          .reverse()
          .map((v) => (
            <div key={v.at} className="flex items-center gap-2 px-1 py-1 text-[11px]">
              <span className="min-w-0 flex-1 truncate text-[hsl(var(--fg-muted))]">
                {new Date(v.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} ·{' '}
                {v.slice.chapterOutlines.length} 章 · {v.proposal.title}
              </span>
              <button
                type="button"
                onClick={() => void onRollback(v)}
                className="shrink-0 rounded-md border border-[hsl(var(--border-soft))] px-2 py-0.5 text-[hsl(var(--accent))]"
              >
                恢复
              </button>
            </div>
          ))
      )}
    </div>
  );
}
