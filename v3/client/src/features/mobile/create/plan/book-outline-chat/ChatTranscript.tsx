/**
 * 全书策划对话流（自 ../BookOutlineChat.tsx 拆出）：逐轮消息（中断态 / 普通气泡 + 末轮追问选项）+
 * 思考中提示 + 错误条 + 应用成功提示（含「去写正文」入口）。无状态展示件。
 */
import { CircleHelp } from 'lucide-react';

import type { BookTurn } from '../../../../planner/book-planner';
import PlannerQuestions from '../../../../planner/PlannerQuestions';

interface Props {
  turns: BookTurn[];
  busy: boolean;
  error: string | null;
  appliedMsg: string | null;
  /** 末轮追问选项「提交所选」= 发送一条消息（与输入框同代码路径） */
  onSend: (text: string) => void;
  /** 应用成功后跳去写正文（缺省不显示入口） */
  onGoWrite?: () => void;
}

export default function ChatTranscript({ turns, busy, error, appliedMsg, onSend, onGoWrite }: Props) {
  return (
    <div className="m-pop flex flex-col gap-2">
      {turns.map((t, i) => (
        <div key={i} className={`${t.role === 'user' ? 'self-end' : 'self-start'} max-w-[88%]`}>
          {t.interrupted ? (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs" data-testid="book-outline-interrupted">
              <p className="font-medium text-amber-700 dark:text-amber-400">📋 内容生成中断</p>
              <p className="mt-1 text-[11px] text-[hsl(var(--fg-muted))]">发送「继续」从断点接着写。</p>
              <details className="mt-1.5">
                <summary className="cursor-pointer text-[11px] text-[hsl(var(--fg-muted))]">查看原始内容</summary>
                <pre className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-lg bg-[hsl(var(--bg))] p-2 text-[11px]">{t.text.slice(0, 3000)}</pre>
              </details>
            </div>
          ) : (
            <div
              className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-xs leading-5 ${
                t.role === 'user' ? 'bg-[hsl(var(--accent))] text-[hsl(var(--accent-fg))]' : 'bg-[hsl(var(--surface))]'
              }`}
            >
              {t.text}
              {t.questions && t.questions.length > 0 && i === turns.length - 1 && !busy && (
                <PlannerQuestions questions={t.questions} busy={busy} onSend={onSend} />
              )}
            </div>
          )}
        </div>
      ))}
      {busy && (
        <p className="self-start text-xs text-[hsl(var(--fg-muted))]">
          <CircleHelp className="mr-1 inline h-3.5 w-3.5 animate-pulse" aria-hidden />
          策划编辑思考中…
        </p>
      )}
      {error && <p className="rounded-lg bg-[hsl(var(--danger))]/10 p-2 text-xs text-[hsl(var(--danger))]">{error}</p>}
      {appliedMsg && (
        <div className="space-y-1.5">
          <p
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2 text-xs text-emerald-600 dark:text-emerald-400"
            data-testid="book-outline-applied"
          >
            {appliedMsg}
          </p>
          {onGoWrite && (
            <button
              type="button"
              onClick={onGoWrite}
              data-testid="book-outline-go-write"
              className="h-9 w-full rounded-xl border border-emerald-500/50 bg-emerald-500/10 text-xs font-medium text-emerald-600 dark:text-emerald-400"
            >
              📖 资料已就绪，去写第 1 章 →
            </button>
          )}
        </div>
      )}
    </div>
  );
}
