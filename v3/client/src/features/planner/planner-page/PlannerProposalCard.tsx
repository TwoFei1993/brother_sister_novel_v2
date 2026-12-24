/**
 * 策划案卡片：题材 / 写作风格下拉 / 人物 / 背景 / 核心矛盾 / 特殊物品 / 章节大纲的展示，
 * 「换一版」重 roll、自由调整提示、「一键开书」入口。
 * 纯展示（无 hook、无状态；受控 select 的值与变更全部由 props 进出）；
 * 从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */
import { ClipboardList, Dices } from 'lucide-react';
import { WRITING_STYLE_LABELS, type WritingStyle } from '@shared/work';
import type { PlannerProposal } from '../planner-llm';
import type { PlannerTurn } from '../sessions';

interface PlannerProposalCardProps {
  proposal: PlannerProposal;
  /** 「换一版」用：取最近一条用户消息重 roll */
  turns: PlannerTurn[];
  bgBusy: boolean;
  importing: boolean;
  writingStyle: WritingStyle;
  onWritingStyleChange: (style: WritingStyle) => void;
  /** 以最近一条用户消息重 roll 一版策划案 */
  onReroll: (lastUserText: string) => void;
  onImport: () => void;
}

export default function PlannerProposalCard({
  proposal: p,
  turns,
  bgBusy,
  importing,
  writingStyle,
  onWritingStyleChange,
  onReroll,
  onImport,
}: PlannerProposalCardProps) {
  return (
    <div className="rounded-2xl border-2 border-[hsl(var(--accent))]/50 bg-[hsl(var(--surface))] p-4" data-testid="proposal-card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-base font-semibold"><ClipboardList className="h-4 w-4 shrink-0" aria-hidden />策划案：{p.title}</p>
        <button
          type="button"
          disabled={bgBusy}
          onClick={() => {
            const lastUser = [...turns].reverse().find((t) => t.role === 'user');
            if (lastUser) onReroll(lastUser.text);
          }}
          data-testid="proposal-reroll"
          title="同要求换一版策划案"
          className="rounded-lg border border-[hsl(var(--border-soft))] px-2.5 py-1 text-xs hover:border-[hsl(var(--accent))] disabled:opacity-40"
        >
          <Dices className="h-4 w-4" aria-hidden />
          换一版
        </button>
      </div>
      <dl className="space-y-2 text-sm">
        <div>
          <dt className="text-xs text-[hsl(var(--fg-muted))]">题材</dt>
          <dd>{p.genre}</dd>
        </div>
        <div>
          <dt className="text-xs text-[hsl(var(--fg-muted))]">写作风格（导入时随书生效）</dt>
          <dd>
            <select
              value={writingStyle}
              onChange={(e) => onWritingStyleChange(e.target.value as WritingStyle)}
              aria-label="写作风格"
              data-testid="planner-writing-style"
              className="mt-1 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 py-1.5 text-sm outline-none focus:border-[hsl(var(--accent))]"
            >
              {Object.entries(WRITING_STYLE_LABELS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[hsl(var(--fg-muted))]">人物</dt>
          <dd>
            <ul className="space-y-1">
              {p.extracted.characters.map((c) => (
                <li key={c.name + c.role}>
                  <span className="font-medium">{c.name}</span>（{c.role}）
                  {c.traits.length > 0 && <span className="text-[hsl(var(--fg-muted))]"> · {c.traits.join(' / ')}</span>}
                </li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[hsl(var(--fg-muted))]">背景</dt>
          <dd className="whitespace-pre-wrap">{p.extracted.background}</dd>
        </div>
        {p.extracted.conflict && (
          <div>
            <dt className="text-xs text-[hsl(var(--fg-muted))]">核心矛盾</dt>
            <dd>{p.extracted.conflict}</dd>
          </div>
        )}
        {(p.extracted.items?.length ?? 0) > 0 && (
          <div>
            <dt className="text-xs text-[hsl(var(--fg-muted))]">特殊物品（{p.extracted.items?.length}）</dt>
            <dd>
              <ul className="space-y-1">
                {p.extracted.items?.map((it) => (
                  <li key={it.name}>
                    <span className="font-medium">{it.name}</span>
                    {it.summary && <span className="block text-xs text-[hsl(var(--fg-muted))]">{it.summary}</span>}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        {(p.extracted.chapters?.length ?? 0) > 0 && (
          <div>
            <dt className="text-xs text-[hsl(var(--fg-muted))]">章节大纲（{p.extracted.chapters?.length} 章）</dt>
            <dd>
              <ol className="list-decimal space-y-1 pl-4">
                {p.extracted.chapters?.map((c) => (
                  <li key={c.index}>
                    <span className="font-medium">{c.title}</span>
                    <span className="block text-xs text-[hsl(var(--fg-muted))]">{c.plot}</span>
                  </li>
                ))}
              </ol>
            </dd>
          </div>
        )}
      </dl>
      {/* 自由调整提示（用户反馈：大纲生成后可反复用自己的话沟通调整） */}
      <p
        data-testid="proposal-adjust-hint"
        className="mt-3 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2 text-xs leading-5 text-[hsl(var(--fg-muted))]"
      >
        💬 不满意？不用重新生成——直接在下方输入框用你自己的话说调整（例：「把第 3 章改成兄妹吵架」、「妹妹性格再软萌一点」、「删掉第三卷」），我会只改对应部分，其余保持不变。可以反复改，满意再开书。
      </p>
      <button
        type="button"
        disabled={importing || bgBusy}
        onClick={onImport}
        data-testid="proposal-import"
        className="mt-3 min-h-[40px] w-full rounded-lg bg-[hsl(var(--accent))] text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
      >
        {importing ? '导入中…（建卡/世界书/物品/作品）' : '没问题，一键开书（导入人物/世界观/物品/大纲）'}
      </button>
    </div>
  );
}
