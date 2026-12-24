/**
 * 策划案卡（自 ../BookOutlineChat.tsx 拆出）：题材/角色/势力/物品/章数摘要 + 自由调整提示 +
 * 策划案全文 + 「确认——一键生成到资料」按钮。无状态展示件，应用由 BookOutlineChat 执行。
 */
import type { PlannerProposal } from '../../../../planner/planner-llm';

interface Props {
  proposal: PlannerProposal;
  applying: boolean;
  /** 应用进行中的按钮文案（按当前阶段） */
  stageText: string;
  onApply: (p: PlannerProposal) => void;
}

export default function ProposalCard({ proposal, applying, stageText, onApply }: Props) {
  return (
    <div className="mt-3 rounded-2xl border-2 border-[hsl(var(--accent))]/50 bg-[hsl(var(--surface))] p-3" data-testid="book-proposal-card">
      <p className="text-sm font-semibold">策划案：{proposal.title}</p>
      <p className="mt-0.5 text-[11px] text-[hsl(var(--fg-muted))]">
        题材：{proposal.genre} · 角色 {proposal.extracted.characters.length} · 势力 {proposal.extracted.factions.length}
        {(proposal.extracted.items?.length ?? 0) > 0 ? ` · 物品 ${proposal.extracted.items?.length}` : ''} ·{' '}
        {(proposal.extracted.chapters ?? []).length} 章大纲
      </p>
      {/* 自由调整提示（用户反馈：大纲生成后可反复用自己的话沟通调整） */}
      <p
        data-testid="book-proposal-adjust-hint"
        className="mt-2 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2.5 py-1.5 text-[11px] leading-4 text-[hsl(var(--fg-muted))]"
      >
        💬 满意前可以反复改：直接在下方输入框用自己的话说调整（例：「把第 3 章改成吵架」「加一个信物道具」），我只改对应部分。
      </p>
      <details className="mt-2">
        <summary className="cursor-pointer text-[11px] text-[hsl(var(--fg-muted))]">查看策划案全文</summary>
        <pre className="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[hsl(var(--bg))] p-2 text-[11px] leading-4">
          {JSON.stringify({ title: proposal.title, genre: proposal.genre, ...proposal.extracted }, null, 1).slice(0, 4000)}
        </pre>
      </details>
      <button
        type="button"
        onClick={() => void onApply(proposal)}
        disabled={applying}
        data-testid="book-proposal-apply"
        className="mt-2 h-10 w-full rounded-xl bg-[hsl(var(--accent))] text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
      >
        {applying ? stageText : '✅ 确认——一键生成到「资料」（含角色卡/世界书）'}
      </button>
    </div>
  );
}
