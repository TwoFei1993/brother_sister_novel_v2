/**
 * 角色卡的资产卡区（从 ../CharacterCard.tsx 拆出）：识别点/禁忌词/表情清单/版本记录的折叠面板 + AI 补全按钮；
 * 纯展示，无 hook（后台任务状态与提交入口由父组件传入）
 */
import { WandSparkles } from 'lucide-react';

import type { BgTaskState } from '../../../../hooks/useBgLlmTask';
import type { DuanjuCharacter } from '@shared/duanju';

import { inputCls, type SaveCharacter } from './common';

interface Props {
  character: DuanjuCharacter;
  save: SaveCharacter;
  /** 「AI 补全资产卡」提交入口 */
  onFill: () => void;
  /** 资产卡补全后台任务的状态（提交入口与进度秒数由它驱动） */
  state: BgTaskState | null;
}

export function AssetCardSection({ character, save, onFill, state }: Props) {
  return (
    // 资产卡四栏（2026-12-08 调研落地）：识别点/禁忌词/表情清单/版本记录——
    // 模型不记得上一张，凭记忆重写=词序详细度都变=模型读到另一个人；出图靠复制卡片不靠现编
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-[hsl(var(--fg-muted))]">
        资产卡（识别点{character.identityMark ? '✓' : '未填'} · 禁忌{character.tabooNotes ? '✓' : '未填'} · 表情 {character.expressionBank?.length ?? 0} 句 · 版本 {character.versionLog?.length ?? 0} 条）
      </summary>
      <button
        type="button"
        onClick={onFill}
        disabled={state?.status === 'submitting' || state?.status === 'running' || !character.name.trim() || !character.profile.trim()}
        data-testid="char-fill-asset-card"
        title="AI 从剧本与档案提取识别点/禁忌词/表情清单——只填缺失栏，已填的不覆盖"
        className="mt-1.5 flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--accent))] disabled:opacity-40"
      >
        <WandSparkles className="h-3 w-3" aria-hidden />
        {state?.status === 'submitting' || state?.status === 'running'
          ? `AI 补全中…（${state.elapsedSec ?? 0}s，可切出）`
          : '✨ AI 补全资产卡（识别点/禁忌/表情）'}
      </button>
      <input
        defaultValue={character.identityMark ?? ''}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v !== (character.identityMark ?? '')) void save({ identityMark: v || undefined });
        }}
        placeholder="固定识别点：一眼验同人的小特征，如 左眼下泪痣／眉骨浅疤／耳后一缕白发（逐帧必须在位）"
        className={`${inputCls} mt-1.5`}
        aria-label="固定识别点"
        data-testid="char-identity-mark"
      />
      <textarea
        defaultValue={character.tabooNotes ?? ''}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v !== (character.tabooNotes ?? '')) void save({ tabooNotes: v || undefined });
        }}
        placeholder={'禁忌词（写这个角色总被画歪的点+原因，逐字注入生图/视频提示词）：\n不要盘发（设定是披发，盘发=变另一个人）；不要浓妆（改变脸型识别）'}
        rows={2}
        className={`${inputCls} mt-1.5`}
        aria-label="禁忌词"
        data-testid="char-taboo-notes"
      />
      <textarea
        defaultValue={(character.expressionBank ?? []).join('\n')}
        onBlur={(e) => {
          const next = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
          if (next.join('\n') !== (character.expressionBank ?? []).join('\n')) void save({ expressionBank: next });
        }}
        placeholder={'表情清单（每行一句微表情短描述，出图选填不现编，4-6 句）：\n平静（目光直视、嘴角自然）\n戒备（眉心微收、目光锐利）\n难过（眼眶微红、视线下垂）'}
        rows={3}
        className={`${inputCls} mt-1.5`}
        aria-label="表情清单"
        data-testid="char-expression-bank"
      />
      {(character.versionLog?.length ?? 0) > 0 && (
        <ul className="mt-1.5 space-y-0.5 text-[11px] text-[hsl(var(--fg-muted))]" data-testid="char-version-log">
          {[...character.versionLog!].reverse().slice(0, 6).map((v, i) => (
            <li key={`${v.at}-${i}`}>· {new Date(v.at).toLocaleDateString('zh-CN')}：{v.note}</li>
          ))}
        </ul>
      )}
      <div className="mt-1.5 flex items-center gap-1.5">
        <input
          id={`char-ver-${character.id}`}
          placeholder="改了什么/为什么（如 第2版：圆脸改鹅蛋脸）"
          className={`${inputCls} h-8 flex-1 text-xs`}
          data-testid="char-version-input"
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const v = (e.target as HTMLInputElement).value.trim();
            if (!v) return;
            void save({ versionLog: [...(character.versionLog ?? []), { at: Date.now(), note: v }] });
            (e.target as HTMLInputElement).value = '';
          }}
        />
        <button
          type="button"
          onClick={() => {
            const el = document.getElementById(`char-ver-${character.id}`) as HTMLInputElement | null;
            const v = el?.value.trim();
            if (!el || !v) return;
            void save({ versionLog: [...(character.versionLog ?? []), { at: Date.now(), note: v }] });
            el.value = '';
          }}
          className="h-8 shrink-0 rounded-lg border border-[hsl(var(--border-soft))] px-2.5 text-xs text-[hsl(var(--accent))]"
          data-testid="char-version-add"
        >
          记一版
        </button>
      </div>
      <p className="mt-1 text-[11px] text-[hsl(var(--fg-muted))]">规矩：改设定先改卡再出图；出了好图/坏图都回来记一笔——卡会越用越准。</p>
    </details>
  );
}
