/**
 * 角色配音面板的「正文识别结果」确认区（从 ../VoiceCastPane.tsx 拆出）：勾选角色后整表重建配音表；纯展示，无 hook
 */
import type { DetectedSpeaker } from '../../../../../lib/tts/mobile-cast';

import { voiceName } from './voiceName';

interface Props {
  detected: DetectedSpeaker[];
  detectedPick: Record<string, boolean>;
  onTogglePick: (name: string, checked: boolean) => void;
  /** 当前配音表（已配声的角色在识别结果里标「现用」） */
  cast: Record<string, string>;
  onAssign: () => void;
  onCancel: () => void;
}

export function DetectedCastPanel({ detected, detectedPick, onTogglePick, cast, onAssign, onCancel }: Props) {
  return (
    <div className="mb-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5" data-testid="cast-detected">
      <p className="mb-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
        正文识别出 {detected.length} 个角色（AI 已归并变体）；确认后配音表整体更新
      </p>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {detected.map((d) => (
          <label key={d.name} className="flex items-center gap-1 rounded-full border border-amber-500/40 px-2 py-1 text-xs text-amber-700 dark:text-amber-400">
            <input
              type="checkbox"
              checked={detectedPick[d.name] ?? false}
              onChange={(e) => onTogglePick(d.name, e.target.checked)}
              data-testid={`detect-pick-${d.name}`}
            />
            {d.name} ×{d.count}
            {cast[d.name] && <span className="opacity-70">现用{voiceName(cast[d.name])}</span>}
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onAssign}
          data-testid="detect-assign-btn"
          className="h-8 flex-1 rounded-lg bg-amber-500 text-xs font-medium text-white"
        >
          按所选更新配音表
        </button>
        <button type="button" onClick={onCancel} className="h-8 flex-1 rounded-lg border border-amber-500/40 text-xs text-amber-700 dark:text-amber-400">
          取消
        </button>
      </div>
    </div>
  );
}
