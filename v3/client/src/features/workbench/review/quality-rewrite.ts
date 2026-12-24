/**
 * 质量面板（QualityPanel「模型重写此段」）的「重写」提示词
 *
 * 在 selectionPrompt（段落级重写任务）之后追加：人物对白规则（dialogue，按章取声线）与
 * 段落约束 / 后文衔接。只服务质量面板——选段浮层（SelectionTools）的「重写」走的是裸
 * selectionPrompt，是已入库的既有行为，两者不共用。
 */
import { dialogue, type Policy } from '@shared/manuscript/policy';

import { selectionPrompt } from '../../../lib/selection-actions';

export interface QualityRewritePromptInput {
  /** 待重写的段落 / 选段 */
  selection: string;
  /** 前文上下文（selectionPrompt 内部取末 400 字） */
  contextBefore: string;
  /** 作品写作策略（人物声线按章取）；缺省或无配置时不附对白规则 */
  policy?: Policy;
  /** 章序（对白规则按章取声线） */
  chapterIndex?: number;
  /** 后文（供衔接参考，只取前 300 字）；缺省不附 */
  contextAfter?: string;
}

/** 段落级重写约束：只要本段、不要续写 */
const SEGMENT_RULE = '避免重复前文。只返回本段，不输出下一段。';

export function rewritePrompt(input: QualityRewritePromptInput): string {
  const parts = [selectionPrompt('rewrite', input.selection, input.contextBefore)];
  const voice = dialogue(input.policy, input.chapterIndex ?? 0);
  if (voice) parts.push(voice);
  parts.push(input.contextAfter ? `${SEGMENT_RULE}后文仅供衔接：${input.contextAfter.slice(0, 300)}` : SEGMENT_RULE);
  return parts.join('\n');
}
