/**
 * 视频超分工作流（从 ../comfy.ts 拆出）：上传 mp4 → SeedVR2（短边 → resolution，保比例，音轨透传）→ 下载 mp4。
 */
import { SEEDVR2_UPSCALE_DEFAULT_WORKFLOW } from '../comfyDefaultWorkflow';
import { ensureComfyHeadroom } from './headroom';
import type { ComfyuiConfig } from './types';
import { runWorkflow, uploadImage, type VideoGenProgress } from './workflow';

export interface ComfyUpscaleResult {
  blob: Blob;
  elapsedSec: number;
}

/**
 * 视频超分完整流程：上传 mp4 → SeedVR2（短边 → resolution，保比例，音轨透传）→ 下载 mp4 blob。
 * 典型：H3 出片 768×1344 → 1080×1890（约 41 秒处理 10 秒片，12GB 显存档参数内置）。
 */
export async function upscaleVideoOnComfy(
  cfg: ComfyuiConfig,
  videoBlob: Blob,
  onProgress: (p: VideoGenProgress) => void,
  resolution = 1080,
): Promise<ComfyUpscaleResult> {
  const base = cfg.url.replace(/\/$/, '');
  const t0 = Date.now();
  const tick = () => onProgress({ phase: 'generating', elapsedSec: Math.round((Date.now() - t0) / 1000) });

  // 内存防线：SeedVR2 DiT(3.2G)+VAE+tiled 解码峰值——刚跑完 H3（8.5G 驻留）时必触发释放
  await ensureComfyHeadroom(base, { vramGb: 5, ramGb: 6 });
  onProgress({ phase: 'uploading', elapsedSec: 0 });
  const videoName = await uploadImage(base, videoBlob, 'to-upscale.mp4', 'video/mp4');
  onProgress({ phase: 'queued', elapsedSec: Math.round((Date.now() - t0) / 1000) });

  const blob = await runWorkflow(
    base,
    SEEDVR2_UPSCALE_DEFAULT_WORKFLOW,
    { '<<VIDEO>>': videoName, '<<RESOLUTION>>': String(resolution) },
    20 * 60 * 1000,
    tick,
  );
  onProgress({ phase: 'done', elapsedSec: Math.round((Date.now() - t0) / 1000) });
  return { blob, elapsedSec: Math.round((Date.now() - t0) / 1000) };
}
