/**
 * 出图提示词机检（2026-12-08 规则固化：H3-Image 四轮受控实验 + 本地无负向通道）。
 *
 * 规则来源（记忆 h3-image-prompt-rules）：
 * - 规则 6：没有负向通道，「不要X / 禁止X」的词根会被当画面内容画出来——高关联概念必须改成正向写法；
 * - 规则 10b：表情不写就默认夸张，且不写 eyes widen / lips part 这类会画到最大档的词；
 * - REF-6：提示词里的「图N」必须等于实际喂给引擎的参考图数。
 * 纯函数、零成本；返回人话警告（空 = 通过）。接线：参考生图提交前（api/duanju.ts）告警不阻塞，测试里对全部出图模板强制零否定词。
 */
import { BARE_EMOTION_RE } from './prompts-video-guardrails';

/** 否定词根（高关联）。「无文字/无水印」这类与主体无关的杂物不在此列（见 NEGATION_WHITELIST）。 */
export const NEGATION_RE = /不要|不得|不能|不可|禁止|禁写|避免|严禁|绝非|切勿|勿|不做|不画|不添加|不沿用|不携带|不持|不看|不替换|不变形|不脏不糊|无人物|无特写/g;

/** 可保留的低关联否定：文字、水印、边框这类杂物（IMG6 例外）。 */
const NEGATION_WHITELIST = /无文字水印|无文字无水印|无文字|无水印|无边框/g;

const COMMON_FACE_OVERSHOOT_RE = /eyes? widen|widening|lips? part|parting|瞳孔骤缩|张大嘴|目瞪口呆/i;

export interface ImagePromptCheckOptions {
  /** 实际喂给引擎的参考图张数（0 = 文生图）；提供时校验「图N」不越界 */
  refCount?: number;
}

/** 出图提示词机检：否定词根 / 夸张表情词 / 参考图序号越界。 */
export function validateImagePrompt(prompt: string, opts: ImagePromptCheckOptions = {}): string[] {
  const issues: string[] = [];
  const stripped = prompt.replace(NEGATION_WHITELIST, '');
  const neg = [...new Set(stripped.match(NEGATION_RE) ?? [])];
  if (neg.length > 0) {
    issues.push(`出图提示词含否定词根「${neg.join('」「')}」——本地引擎无负向通道，被点名的内容会被画出来，请改成正向写法（写要画成的样子）`);
  }
  if (COMMON_FACE_OVERSHOOT_RE.test(prompt)) {
    issues.push('含 eyes widen / lips part / 瞳孔骤缩 类表情词——会画到最大档的夸张脸，请改成肌肉动作（眼睑微抬、双唇相合等）');
  }
  const bare = BARE_EMOTION_RE.exec(prompt);
  if (bare) {
    issues.push(`含裸情绪词「${bare[0]}」——写成可见的肌肉与视线细节，不写情绪结论`);
  }
  if (opts.refCount !== undefined) {
    const nums = [...prompt.matchAll(/图([0-9])/g)].map((m) => Number(m[1]));
    const max = nums.length > 0 ? Math.max(...nums) : 0;
    if (max > opts.refCount) {
      issues.push(`提示词引用了「图${max}」，实际只喂了 ${opts.refCount} 张参考图——文图数量必须一致`);
    }
  }
  return issues;
}
