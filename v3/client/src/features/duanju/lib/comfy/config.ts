/**
 * 本地 ComfyUI 引擎配置与探活（从 ../comfy.ts 拆出）：
 * localStorage 存取（含旧结构 {url, workflow} 迁移）、引擎地址缺省推断、GET /system_stats 探活。
 */
import type { ComfyuiConfig } from './types';

const CFG_KEY = 'v3-comfyui-config';

/**
 * 引擎地址缺省：本机访问（localhost/127.0.0.1）且用户未配置时预填本地引擎默认地址——
 * 新浏览器/新会话开箱即用；远程访问（手机/生产站）留空并提示填局域网地址（127.0.0.1 在那些设备上指其自身，不可用）。
 */
const DEFAULT_LOCAL_URL = 'http://127.0.0.1:8188';

function defaultUrl(): string {
  try {
    return /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? DEFAULT_LOCAL_URL : '';
  } catch {
    return '';
  }
}

export function loadComfyConfig(): ComfyuiConfig {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ComfyuiConfig> & { workflow?: string };
      // 迁移：旧结构 {url, workflow} → {url, videoWorkflow, imageWorkflow}
      return {
        url: typeof parsed.url === 'string' && parsed.url ? parsed.url : defaultUrl(),
        videoWorkflow: typeof parsed.videoWorkflow === 'string' ? parsed.videoWorkflow : (parsed.workflow ?? ''),
        imageWorkflow: typeof parsed.imageWorkflow === 'string' ? parsed.imageWorkflow : '',
        videoQuality: parsed.videoQuality ?? 'high',
        promptOptimizer: parsed.promptOptimizer === true,
      };
    }
  } catch {
    /* 损坏即重置 */
  }
  return { url: defaultUrl(), videoWorkflow: '', imageWorkflow: '', videoQuality: 'high', promptOptimizer: false };
}

export function saveComfyConfig(cfg: ComfyuiConfig): void {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
}

/** 探活：GET /system_stats（2 秒超时） */
export async function pingComfy(url: string): Promise<{ ok: boolean; detail?: string }> {
  try {
    const r = await fetch(`${url.replace(/\/$/, '')}/system_stats`, { signal: AbortSignal.timeout(2000) });
    return { ok: r.ok };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : '网络错误' };
  }
}
