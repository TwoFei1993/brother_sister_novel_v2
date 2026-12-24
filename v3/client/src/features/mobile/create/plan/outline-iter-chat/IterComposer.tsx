/**
 * 大纲迭代聊天的输入区（自 ../OutlineIterChat.tsx 拆出）：「确认生成新版本」按钮（AI 提示关键词时显示，
 * 点击=发送关键词，与输入框同代码路径）+ 输入框与发送。无状态展示件，受控值与发送由 OutlineIterChat 持有。
 */
import { ITER_KEYWORD } from '../../../../planner/iter-llm';

interface Props {
  showConfirm: boolean;
  onConfirm: () => void;
  input: string;
  busy: boolean;
  onInput: (value: string) => void;
  onSend: (text: string) => void;
}

export default function IterComposer({ showConfirm, onConfirm, input, busy, onInput, onSend }: Props) {
  return (
    <>
      {/* 确认按钮：AI 回复提示了关键词时显示（点击=发送关键词） */}
      {showConfirm && (
        <button
          type="button"
          onClick={onConfirm}
          data-testid="iter-confirm-btn"
          className="mx-4 mb-2 h-10 shrink-0 rounded-xl bg-amber-500/90 text-sm font-medium text-white"
        >
          确认生成新版本（= 发送「{ITER_KEYWORD.slice(0, 12)}…」）
        </button>
      )}
      {/* 输入行 */}
      <div className="safe-bottom flex shrink-0 gap-2 border-t border-[hsl(var(--border-soft))] px-4 py-2">
        <input
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void onSend(input)}
          placeholder="这一章想怎么改？"
          disabled={busy}
          data-testid="iter-input"
          className="h-10 min-w-0 flex-1 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))] disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => void onSend(input)}
          disabled={busy || !input.trim()}
          data-testid="iter-send-btn"
          className="h-10 shrink-0 rounded-xl bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
        >
          发送
        </button>
      </div>
    </>
  );
}
