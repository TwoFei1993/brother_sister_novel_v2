/**
 * 向导输入区（safe-bottom 适配 APK 导航条）：textarea（Enter 发送 / Shift+Enter 换行 /
 * 输入法合成中不发）、后台生成提示、发送按钮。受控 textarea 的值与变更全部由 props 进出。
 * 纯展示（无 hook、无状态）；从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */

interface PlannerComposerProps {
  value: string;
  onChange: (value: string) => void;
  bgBusy: boolean;
  /** 导入建书中：与 bgBusy 一样禁用输入 */
  importing: boolean;
  /** 以输入框当前内容发送（fromInput 语义由父级决定） */
  onSend: () => void;
}

export default function PlannerComposer({ value, onChange, bgBusy, importing, onSend }: PlannerComposerProps) {
  return (
    <div className="safe-bottom shrink-0 border-t border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 pb-3 pt-2 md:px-4 md:py-3">
      <div className="mx-auto flex max-w-3xl items-center gap-2">
        {/* 无字数上限（用户需求：可直接粘贴整本书大纲/设定长文，支持分次补充粘贴） */}
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.nativeEvent.isComposing && !bgBusy) {
              e.preventDefault();
              onSend();
            }
          }}
          rows={3}
          disabled={bgBusy || importing}
          placeholder="描述你的创作想法…（支持直接粘贴整本书大纲/设定长文，可分次补充粘贴，无字数上限；Enter 发送，Shift+Enter 换行）"
          aria-label="向导输入"
          data-testid="planner-input"
          className="max-h-56 min-h-[72px] min-w-0 flex-1 resize-y rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2 text-sm outline-none placeholder:text-[hsl(var(--fg-muted))] focus:border-[hsl(var(--accent))]"
        />
        {bgBusy && (
          <span className="shrink-0 px-2 text-[11px] text-[hsl(var(--fg-muted))]" data-testid="planner-bg-hint">
            后台生成中
          </span>
        )}
        <button
          type="button"
          onClick={onSend}
          disabled={bgBusy || importing || !value.trim()}
          data-testid="planner-send"
          className="h-10 shrink-0 rounded-lg bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
        >
          发送
        </button>
      </div>
    </div>
  );
}
