/**
 * 角色配音面板的工具栏（从 ../VoiceCastPane.tsx 拆出）：标题 + 重新自动分配 + 说明 + 识别正文/AI 分配按钮；纯展示，无 hook
 */
interface Props {
  onReassignAll: () => void;
  onScan: () => Promise<void>;
  scanning: boolean;
  onAiAssign: () => Promise<void>;
  aiStage: 'idle' | 'cards' | 'picking';
  /** 绑定角色与已配声名字都为空（AI 分配无输入可依据） */
  empty: boolean;
}

export function CastToolbar({ onReassignAll, onScan, scanning, onAiAssign, aiStage, empty }: Props) {
  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="m-serif text-sm font-semibold">角色配音</h2>
        <button
          type="button"
          onClick={onReassignAll}
          data-testid="cast-auto-btn"
          className="rounded-lg border border-[hsl(var(--border-soft))] px-2.5 py-1 text-xs text-[hsl(var(--accent))]"
        >
          ↻ 重新自动分配
        </button>
      </div>
      <p className="mb-2 text-xs leading-5 text-[hsl(var(--fg-muted))]">
        点角色换声；对白按说话人自动选声。首次进入已自动分配初始音色，可随时修改。
      </p>
      <div className="mb-2 flex gap-2">
        <button
          type="button"
          onClick={() => void onScan()}
          disabled={scanning}
          data-testid="cast-scan-btn"
          className="h-8 flex-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))] disabled:opacity-40"
        >
          {scanning ? '扫描中…' : '🔍 识别正文角色（全量）'}
        </button>
        <button
          type="button"
          onClick={() => void onAiAssign()}
          disabled={aiStage !== 'idle' || empty}
          data-testid="cast-ai-btn"
          className="h-8 flex-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))] disabled:opacity-40"
        >
          {aiStage === 'cards' ? '拉取角色卡…' : aiStage === 'picking' ? 'AI 选声中…' : '🤖 AI 智能分配'}
        </button>
      </div>
    </>
  );
}
