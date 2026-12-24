/**
 * 生成流重试与输出预算（自 shared/src/hooks/generation-flow.ts 拆出）：
 * - shouldRetry / retryDelayMs / sleep：网络类错误自动重试（指数退避 ≤2 次，可中断）
 * - calcOutputBudget：单次生成的输出预算（由章节目标字数反推）
 */
import type { GenerationError } from './errors';

/** 网络类错误码（server LLM_NET/LLM_TIMEOUT + 客户端 network/静默断流）——可自动重试 */
const RETRYABLE_CODES = new Set(['LLM_NET', 'LLM_TIMEOUT', 'network', 'streamIncomplete']);
/** 额外重试次数上限（首次为 attempt=0，共至多 3 次尝试） */
export const MAX_RETRIES = 2;

/**
 * 是否应自动重试（§9.1）：网络类错误、尚未产出任何内容、重试额度未用尽。
 * 已产出内容 → 不重试（走 §9.2 partialKept「继续」路径，避免重复前文）。
 * streamIncomplete（静默断流）按网络类处理：0 chunk 可重试，已有半成品不重试。
 */
export function shouldRetry(error: GenerationError, chunksReceived: number, attempt: number): boolean {
  if (chunksReceived > 0) return false;
  if (attempt >= MAX_RETRIES) return false;
  return RETRYABLE_CODES.has(error.code);
}

/** 重试退避：5s → 15s（实测上游 529 过载窗口常达数十秒，原 1s/3s 的重试只会连续撞墙） */
export function retryDelayMs(attempt: number): number {
  return attempt === 1 ? 5000 : 15000;
}

/** 可中断 sleep（退避等待；signal 触发即以 AbortError 拒绝） */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      },
      { once: true },
    );
  });
}

/**
 * 单次生成的输出预算（token）：由章节目标字数反推，而非固定值。
 *
 * 演进一（「写到一半就没了」的第一性修复）：effMaxTokens 与目标字数挂钩——推理模型思考流与
 * 正文共用 max_tokens（M3.1 实测思考可烧 12000+），固定值下思考吃多正文被上游腰斩。
 * 演进二（字数失控修复，生产实证：目标 3000 字实际生成 15683/18137 字）：
 * 中文 token 密度 ≈0.65-0.7 token/字（1 token≈1.5 字），旧公式按 1.5 token/字换算——
 * 方向反了，给正文留了目标 3-4 倍的容量；「写满 max_tokens」型模型（M3.1-Flash）直接放飞。
 * 新公式：max_tokens = (目标+500 buffer)×0.75 token（正文硬上限）；思考独立计：MiniMax
 * anthropic 端点实测 budget_tokens 是思考的独立预算、正文仍受完整 max_tokens 约束（15163 字
 * 生产案例反推：4500+5400 tokens≈1.5 万字），故 thinking 开启不再做总数 ×2 补偿（那会把
 * 正文上限翻倍）。floor 统一 2048（thinking 的 budget_tokens=max/2，2625 时=1312 仍满足协议
 * ≥1024，无需抬总预算）；重试/续写轮再乘 scale，封顶 64000。
 */
export function calcOutputBudget(targetWords: number, thinking: boolean, scale = 1): number {
  const bodyTokens = Math.ceil((targetWords + 500) * 0.75);
  const floor = 2048;
  return Math.min(Math.max(bodyTokens, floor) * scale, 64000);
}
