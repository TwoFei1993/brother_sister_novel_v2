/**
 * 向导聊天流：对话轮次气泡（中断态折叠 / 普通态；最后一条 assistant 的提问可交互、历史提问只读）、
 * 新会话空态示例想法、后台生成中提示、错误提示。
 * 纯展示（自身无 hook、无状态）；内部 PlannerQuestions 的条件渲染结构与 key 与原内联写法逐字一致，
 * 其内部勾选状态不受拆分影响。从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */
import { CircleHelp } from 'lucide-react';
import PlannerQuestions from '../PlannerQuestions';
import type { PlannerTurn } from '../sessions';

interface PlannerTurnsProps {
  turns: PlannerTurn[];
  bgBusy: boolean;
  /** 后台任务已运行秒数（plannerBg.state?.elapsedSec） */
  elapsedSec: number | undefined;
  error: string | null;
  onSend: (text: string) => void;
  /** 跳过剩余提问，基于已回答信息直接出策划案 */
  onGenerateDirect: () => void;
}

export default function PlannerTurns({ turns, bgBusy, elapsedSec, error, onSend, onGenerateDirect }: PlannerTurnsProps) {
  return (
    <>
      {turns.map((t, i) => (
        <div key={i} className={`m-pop ${t.role === 'user' ? 'flex justify-end' : 'flex justify-start'}`}>
          {t.interrupted ? (
            <div
              className="w-full rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm"
              data-testid="planner-interrupted"
            >
              <p className="font-medium text-amber-700 dark:text-amber-400">📋 大纲内容生成中断（流式断开/输出过长）</p>
              <p className="mt-1 text-xs leading-5 text-[hsl(var(--fg-muted))]">
                已生成的部分保留在下方（点开查看原始内容）。点输入框发送「继续」，我会从断点接着写。
              </p>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-[hsl(var(--fg-muted))]">查看已生成的原始内容</summary>
                <pre className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded-lg bg-[hsl(var(--bg))] p-2 text-[11px] leading-4 text-[hsl(var(--fg-muted))]">
                  {t.text.slice(0, 4000)}
                </pre>
              </details>
            </div>
          ) : (
            <div
              data-testid={`planner-turn-${t.role}`}
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                t.role === 'user'
                  ? 'bg-[hsl(var(--accent))] text-[hsl(var(--accent-fg))]'
                  : 'border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))]'
              }`}
            >
              {t.text}
              {/* 问题交互：仅最后一条 assistant 消息可多选合并提交，历史消息只读展示 */}
              {t.questions && t.questions.length > 0 && (
                i === turns.length - 1 && !bgBusy ? (
                  <PlannerQuestions questions={t.questions} busy={bgBusy} onSend={onSend} onGenerateDirect={onGenerateDirect} />
                ) : (
                  <ul className="mt-2 space-y-2 border-t border-[hsl(var(--border-soft))] pt-2 text-xs" data-testid="planner-questions">
                    {t.questions.map((item, qi) => (
                      <li key={qi}>
                        <p className="mb-1 flex items-center gap-1.5"><CircleHelp className="h-4 w-4 shrink-0" aria-hidden />{item.q}</p>
                        {item.options.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {item.options.map((opt) => (
                              <span
                                key={opt}
                                className="rounded-full border border-[hsl(var(--border-soft))] px-2.5 py-1 text-[hsl(var(--fg-muted))]"
                              >
                                {opt}
                              </span>
                            ))}

                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>
          )}
        </div>
      ))}

      {/* 空态引导（走查条目⑧）：新会话只有一条欢迎气泡时，给可点的示例想法，降低空白首屏的启动门槛 */}
      {turns.length <= 1 && !bgBusy && (
        <div className="flex flex-col items-center gap-3 pt-8 text-center" data-testid="planner-empty-guide">
          <p className="text-sm text-[hsl(var(--fg-muted))]">试一个开头（点击直接发送）：</p>
          <div className="flex flex-wrap justify-center gap-2">
            {[
              '写一本末世题材的兄妹互动小说，妹妹有净化异能',
              '星际题材，哥哥是飞船工程师，妹妹是AI人格',
              '都市日常向，兄妹合开一家深夜便利店',
            ].map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => onSend(idea)}
                data-testid="planner-idea-chip"
                className="rounded-full border border-[hsl(var(--border-soft))] px-3.5 py-2 text-xs text-[hsl(var(--fg))] transition-colors hover:border-[hsl(var(--accent))] hover:text-[hsl(var(--accent))]"
              >
                {idea}
              </button>
            ))}
          </div>
        </div>
      )}

      {bgBusy && (
        <div className="flex justify-start">
          <div className="rounded-2xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-4 py-2.5 text-sm text-[hsl(var(--fg-muted))]">
            <span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-[hsl(var(--accent))]" />
            向导生成中…（已等 {elapsedSec ?? 0}s）——可切出 App，回来自动回填
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-[hsl(var(--danger))]/10 p-2 text-sm text-[hsl(var(--danger))]" data-testid="planner-error">
          {error}
        </p>
      )}
    </>
  );
}
