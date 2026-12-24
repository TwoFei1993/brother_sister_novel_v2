/**
 * 角色卡的服装库区（从 ../CharacterCard.tsx 拆出，B5 闭环）：AI 生成清单+白底商品图 → 点选一套设当前穿着；
 * 含配音音色下拉。纯展示，无 hook（后台任务状态、逐套生图忙碌标记与提交入口由父组件传入）
 */
import { WandSparkles } from 'lucide-react';

import { duanjuFileUrl } from '../../../../api/duanju';
import type { BgTaskState } from '../../../../hooks/useBgLlmTask';
import { MINIMAX_VOICES } from '../../../../lib/tts/voice-catalog';
import type { DuanjuCharacter } from '@shared/duanju';

import { inputCls, type SaveCharacter } from './common';

interface Props {
  workId: string;
  character: DuanjuCharacter;
  save: SaveCharacter;
  /** 「AI 设计 6 套服装」提交入口 */
  onGenerate: () => void;
  /** LLM 出清单后的逐套本地生图进行中 */
  outfitBusy: boolean;
  /** 服装库设计后台任务的状态 */
  state: BgTaskState | null;
}

export function OutfitLibrarySection({ workId, character, save, onGenerate, outfitBusy, state }: Props) {
  return (
    // 服装库（B5 闭环）：AI 生成清单+白底商品图 → 点选一套设当前穿着
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-[hsl(var(--fg-muted))]">
        服装库（{character.outfits?.length ?? 0} 套）{character.currentOutfit ? ` · 当前：${character.currentOutfit.slice(0, 18)}${character.currentOutfit.length > 18 ? '…' : ''}` : ''}
      </summary>
      <button
        type="button"
        onClick={onGenerate}
        disabled={state?.status === 'submitting' || state?.status === 'running' || outfitBusy}
        data-testid="char-gen-outfits"
        className="mt-1.5 flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))] disabled:opacity-40"
        title="按角色人设 AI 设计 6 套服装（清单+白底商品图，本地免费）"
      >
        <WandSparkles className="h-3 w-3" aria-hidden />
        {state?.status === 'submitting' || state?.status === 'running'
          ? 'AI 设计服装中…（可切出）'
          : outfitBusy
            ? '生成服装图中…'
            : '✨ AI 设计 6 套服装'}
      </button>
      {(character.outfitImages?.length ?? 0) > 0 && (
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
          {character.outfitImages!.map((img, i) => (
            <button
              key={img.id}
              type="button"
              onClick={() => void save({ currentOutfit: character.outfits?.[i] ?? character.currentOutfit })}
              title={character.outfits?.[i] ?? `第 ${i + 1} 套`}
              className={`h-24 w-24 shrink-0 overflow-hidden rounded-lg border ${
                character.currentOutfit && character.outfits?.[i] === character.currentOutfit
                  ? 'border-[hsl(var(--accent))] ring-1 ring-[hsl(var(--accent))]'
                  : 'border-[hsl(var(--border-soft))]'
              }`}
            >
              <img src={duanjuFileUrl(workId, img.path)} alt={`服装 ${i + 1}`} className="h-full w-full object-contain" />
            </button>
          ))}
        </div>
      )}
      <textarea
        defaultValue={(character.outfits ?? []).join('\n')}
        onBlur={(e) => {
          const next = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
          if (next.join('\n') !== (character.outfits ?? []).join('\n')) void save({ outfits: next });
        }}
        placeholder={'每行一套服装（分帧生图时注入；也可手写后自行生图）：\n白色立领衬衫＋深灰百褶裙＋黑色乐福鞋'}
        rows={3}
        className={`${inputCls} mt-1.5`}
        aria-label="服装库"
      />
      <input
        defaultValue={character.currentOutfit ?? ''}
        onBlur={(e) => {
          if (e.target.value !== (character.currentOutfit ?? '')) void save({ currentOutfit: e.target.value.trim() || undefined });
        }}
        placeholder="当前穿着（点上方图自动填；分帧生图注入；空=用档案里的服装描述）"
        className={`${inputCls} mt-1.5`}
        aria-label="当前穿着"
      />
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="shrink-0 text-[11px] text-[hsl(var(--fg-muted))]">配音音色</span>
        <select
          defaultValue={character.voiceId ?? ''}
          onChange={(e) => void save({ voiceId: e.target.value || undefined })}
          className="h-8 min-w-0 flex-1 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none"
          aria-label="配音音色"
          title="成片合成时该角色台词的 TTS 音色（minimax，跨镜头一致）——单人台词镜头自动生效；留空用 H3 生成原声"
        >
          <option value="">（不配音——用生成原声）</option>
          {MINIMAX_VOICES.map((v) => (
            <option key={v.voice} value={v.voice}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
    </details>
  );
}
