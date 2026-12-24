/**
 * 全书策划对话的输入区（自 ../BookOutlineChat.tsx 拆出）：「直接生成策划案」按钮（非忙时）+ 输入框与发送。
 * 无状态展示件，受控值与发送由 BookOutlineChat 持有。
 */
import { Wand2 } from 'lucide-react';

interface Props {
  input: string;
  busy: boolean;
  onInput: (value: string) => void;
  onSend: (text: string) => void;
}

export default function ChatComposer({ input, busy, onInput, onSend }: Props) {
  return (
    <>
      {/* 🎯 直接生成（跳过一切提问，AI 替你拍板所有未定项直接出完整策划案） */}
      {!busy && (
        <div className="shrink-0 px-4 pb-1">
          <button
            type="button"
            onClick={() => onSend('【直接生成】跳过提问，基于我已表达的想法直接拍板所有未定项，输出完整策划案。')}
            data-testid="book-outline-fast"
            className="flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-[hsl(var(--accent))]/40 bg-[hsl(var(--accent))]/5 text-xs text-[hsl(var(--accent))]"
          >
            <Wand2 className="h-3.5 w-3.5" aria-hidden />
            直接生成策划案（不想被提问，AI 替你决定一切）
          </button>
        </div>
      )}

      {/* 输入行（无字数上限：支持直接粘贴整本书大纲/设定长文，可分次补充粘贴） */}
      <div className="safe-bottom flex shrink-0 gap-2 border-t border-[hsl(var(--border-soft))] px-4 py-2">
        <textarea
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void onSend(input);
            }
          }}
          rows={2}
          placeholder="这本书的任何想法（支持直接粘贴整本书大纲/设定长文，可分次补充）"
          disabled={busy}
          data-testid="book-outline-input"
          className="max-h-32 min-h-[40px] min-w-0 flex-1 resize-y rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 py-2 text-sm outline-none focus:border-[hsl(var(--accent))] disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => void onSend(input)}
          disabled={busy || !input.trim()}
          data-testid="book-outline-send"
          className="h-10 shrink-0 rounded-xl bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
        >
          发送
        </button>
      </div>
    </>
  );
}
