/**
 * 角色卡的档案动作区（从 ../CharacterCard.tsx 拆出）：「AI 重生成外观档案」（后台任务）+「生成大头照锚点」两个按钮；
 * 纯展示，无 hook
 */
import { ImageIcon, WandSparkles } from 'lucide-react';

import type { BgTaskState } from '../../../../hooks/useBgLlmTask';

interface Props {
  /** 「AI 重生成外观档案」提交入口 */
  onRegenerate: () => void;
  /** 档案重生成后台任务的状态（禁用与进度秒数由它驱动） */
  state: BgTaskState | null;
  /** 生成正脸大头照锚点（4:5） */
  onGenerateAnchor: () => Promise<void>;
  generating: boolean;
  saving: boolean;
}

export function ProfileActions({ onRegenerate, state, onGenerateAnchor, generating, saving }: Props) {
  return (
    // 档案重生成（后台任务：切出安全）
    <div className="mt-2">
      <button
        type="button"
        onClick={onRegenerate}
        disabled={state?.status === 'submitting' || state?.status === 'running'}
        data-testid="char-regen-profile"
        className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))] disabled:opacity-40"
        title="结合剧本重新生成更详细的外观档案（生图一致性的事实源）"
      >
        <WandSparkles className="h-3 w-3" aria-hidden />
        {state?.status === 'submitting' || state?.status === 'running'
          ? `重生成中…（${state.elapsedSec ?? 0}s，可切出）`
          : '✨ AI 重生成外观档案'}
      </button>
      <button
        type="button"
        onClick={() => void onGenerateAnchor()}
        disabled={generating || saving}
        data-testid="char-gen-anchor"
        className="mt-1.5 flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--accent))] disabled:opacity-40"
        title="正脸大头照锚点（4:5）——分帧参考图建议选它：脸最稳，三视图整图会把景别往全身带"
      >
        <ImageIcon className="h-3 w-3" aria-hidden />
        生成大头照锚点
      </button>
    </div>
  );
}
