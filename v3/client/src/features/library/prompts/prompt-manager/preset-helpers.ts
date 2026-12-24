/**
 * 提示词管理器的预设辅助：marker 判定、prompt_order 分组定位与加载规范化、
 * token 干跑用的宏环境与空扫描结果。纯函数与模块级常量，不依赖 React。
 * 从 ../PromptManager.tsx 拆出（原文件超 300 行）。
 */
import type { TavernPreset, TavernPrompt } from '@shared/tavern';
import type { MacroEnv } from '../../../../engine/types';

/** 一期装配感知的 marker 集（与 assemble.ts blocks 键一致 + 常见占位符） */
const MARKER_IDS = new Set([
  'main', 'chatHistory', 'worldInfoBefore', 'worldInfoAfter',
  'charDescription', 'charPersonality', 'scenario', 'dialogueExamples', 'jailbreak',
]);

/** prompt_order 排序单元（从 TavernPreset 派生，shared 未单独导出该类型） */
export type OrderEntry = NonNullable<TavernPreset['prompt_order']>[number]['order'][number];

export const isMarker = (p: TavernPrompt | undefined): boolean =>
  p?.marker === true || (p !== undefined && MARKER_IDS.has(p.identifier));

/** 干跑宏环境：变量恒空、{{user}}/{{char}} 占位 */
export const DRY_ENV: MacroEnv = {
  user: '你',
  char: '角色',
  getVar: () => undefined,
  setVar: () => undefined,
  scope: 'work',
};

export const EMPTY_SCAN = { before: [], after: [], depthEntries: [], activatedIds: [] };

/** prompt_order 分组定位：优先 character_id=100001，回退首组 */
export function orderGroupIndex(raw: TavernPreset): number {
  const groups = raw.prompt_order ?? [];
  const idx = groups.findIndex((g) => g.character_id === 100001);
  return idx >= 0 ? idx : 0;
}

/** 加载后规范化：无 prompt_order 时按 prompts 顺序全启用补建 */
export function normalizePreset(raw: TavernPreset): TavernPreset {
  if (raw.prompt_order?.length) return raw;
  return {
    ...raw,
    prompt_order: [
      {
        character_id: 100001,
        order: raw.prompts.map((p) => ({ identifier: p.identifier, enabled: true })),
      },
    ],
  };
}
