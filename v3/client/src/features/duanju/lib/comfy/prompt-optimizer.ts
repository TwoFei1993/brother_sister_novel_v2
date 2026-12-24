/**
 * H3 提示词优化器（从 ../comfy.ts 拆出）：
 * 在线优化（AICG3D 插件，与 ComfyUI 同机）+ 本地缓存（同 prompt+task+duration 复用上次结果）。
 */
import type { ComfyuiConfig } from './types';

/**
 * C1：H3 提示词优化器（AICG3D 插件，与 ComfyUI 同机）。
 * 六段式结构化 + <d>[Chinese]</d> 对白 + 首尾帧锚点声明；失败静默回退原 prompt（增益非依赖）。
 * 注意优化器自身需在插件设置里配好 LLM 通道（云端 API 或本地 GGUF）才会生效。
 */
export async function optimizePromptOnComfy(
  cfg: ComfyuiConfig,
  prompt: string,
  opts: { duration: number; task?: string } = { duration: 5 },
): Promise<string> {
  const base = cfg.url.replace(/\/$/, '');
  try {
    const r = await fetch(`${base}/aicg3d/goohai/minimax-h3/prompt-optimizer/optimize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        task: opts.task ?? 'i2va',
        duration: opts.duration,
        request_id: `v3-${Date.now()}`,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) return prompt;
    const j = (await r.json()) as { prompt?: string };
    return typeof j.prompt === 'string' && j.prompt.trim() ? j.prompt : prompt;
  } catch {
    return prompt; // 优化器不可用（未装/未配）不阻塞生成
  }
}

/** 优化结果来源（可见性提示用）：optimized=本次在线优化 / cache=命中缓存 / fallback=回退模板版 */
export type OptimizedSource = 'optimized' | 'cache' | 'fallback';

/** djb2 字符串 hash（缓存 key：内容不变则不重复调 LLM——重 roll 抽卡高频场景省钱省时） */
function djb2(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const OPT_CACHE_PREFIX = 'v3-opt-cache-';

/**
 * 带缓存的优化（快赢 1+2）：同 prompt+task+duration 直接复用上次结果；
 * 返回来源供 UI 提示「✓ 已六段式优化 / ⤵ 模板版回退」——优化器失效不再静默。
 */
export async function optimizePromptCached(
  cfg: ComfyuiConfig,
  prompt: string,
  opts: { duration: number; task?: string } = { duration: 5 },
): Promise<{ text: string; source: OptimizedSource }> {
  const key = `${OPT_CACHE_PREFIX}${djb2(`${opts.task ?? 'i2va'}|${opts.duration}|${prompt}`)}`;
  try {
    const cached = localStorage.getItem(key);
    if (cached) return { text: cached, source: 'cache' };
  } catch {
    /* localStorage 不可用则直调 */
  }
  const text = await optimizePromptOnComfy(cfg, prompt, opts);
  const source: OptimizedSource = text !== prompt ? 'optimized' : 'fallback';
  if (source === 'optimized') {
    try {
      localStorage.setItem(key, text);
    } catch {
      /* 存不进就算了 */
    }
  }
  return { text, source };
}
