/**
 * 大纲迭代对话流（自 ../OutlineIterChat.tsx 拆出）：空态示例 + 逐轮气泡 + 思考中提示。
 * 无状态展示件；listRef 由 OutlineIterChat 创建（scrollBottom 的滚动锚点）并透传。
 */
import type { RefObject } from 'react';

import type { ChatLine } from './iter-chat-helpers';

interface Props {
  history: readonly ChatLine[];
  busy: boolean;
  listRef: RefObject<HTMLDivElement | null>;
}

export default function IterTranscript({ history, busy, listRef }: Props) {
  // 聊天流
  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {history.length === 0 && (
        <p className="py-8 text-center text-xs text-[hsl(var(--fg-muted))]">
          例：「第2章太平淡，结尾想要一个反转」→ 助手确认要点后，点下方按钮生成新版本
        </p>
      )}
      <div className="flex flex-col gap-2">
        {history.map((l, i) => (
          <div
            key={i}
            className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-5 whitespace-pre-wrap ${
              l.role === 'user'
                ? 'self-end bg-[hsl(var(--accent))] text-[hsl(var(--accent-fg))]'
                : 'self-start bg-[hsl(var(--surface))]'
            }`}
          >
            {l.content}
          </div>
        ))}
        {busy && <p className="self-start text-xs text-[hsl(var(--fg-muted))]">…思考中</p>}
      </div>
    </div>
  );
}
