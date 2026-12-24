/**
 * 本地生视频工作流（从 ../comfy.ts 拆出）：内置模板按模式选择（i2v / t2v / flf2v / ref2v）、
 * 时长→帧数换算、画质预设与对白步数分档的数值覆盖、视频任务的提交与轮询。
 */
import {
  HYPERFLOW_I2V_DEFAULT_WORKFLOW,
  HYPERFLOW_T2V_DEFAULT_WORKFLOW,
  HYPERFLOW_FLF2V_DEFAULT_WORKFLOW,
  HYPERFLOW_REF2V_DEFAULT_WORKFLOW,
} from '../comfyDefaultWorkflow';
import { ensureComfyHeadroom } from './headroom';
import type { ComfyuiConfig, VideoQualityPreset } from './types';
import { pollWorkflow, submitWorkflow, uploadImage, type VideoGenProgress } from './workflow';

/** 视频模式（决定内置模板选择；用户自定义模板优先于全部内置） */
export type VideoWorkflowMode = 'i2v' | 't2v' | 'flf2v' | 'ref2v';

/** 视频实际生效的 workflow 文本：用户自定义优先；内置按模式选（无 extra 时 i2v） */
export function effectiveVideoWorkflow(cfg: ComfyuiConfig, mode: VideoWorkflowMode = 'i2v'): string {
  if (cfg.videoWorkflow.trim()) return cfg.videoWorkflow.trim();
  const byMode: Record<VideoWorkflowMode, string> = {
    i2v: HYPERFLOW_I2V_DEFAULT_WORKFLOW,
    t2v: HYPERFLOW_T2V_DEFAULT_WORKFLOW,
    flf2v: HYPERFLOW_FLF2V_DEFAULT_WORKFLOW,
    ref2v: HYPERFLOW_REF2V_DEFAULT_WORKFLOW,
  };
  return byMode[mode];
}

/** 镜头秒数 → 生成帧数（24fps，snap 到模型 17k+5 帧网格；官方表达式为 Python % 语义，JS 需补正负数取模） */
export function framesForDuration(sec: number): number {
  const raw = Math.max(5, Math.round(sec * 24));
  return raw + ((((5 - (raw % 17)) % 17) + 17) % 17);
}

// ---------- 视频画质预设（默认高；用户在设置页切换） ----------

/** 预设 → 尺寸/步数覆盖（未匹配字段保持模板原值 = 默认高规格） */
export const VIDEO_QUALITY_PRESETS: Record<VideoQualityPreset, { width: number; height: number; steps: number }> = {
  high: { width: 768, height: 1344, steps: 6 }, // 竖屏默认（与分镜帧同尺寸零缩放；官方推荐 6 步）
  standard: { width: 640, height: 1152, steps: 4 },
  draft: { width: 512, height: 896, steps: 4 }, // 抽卡预演（低分辨率快验）
};

/** 画质覆盖（纯函数可测）：找 H3 生成节点改 width/height、Sigmas 节点改 steps */
export function applyVideoQuality(wf: Record<string, unknown>, preset: VideoQualityPreset): void {
  const q = VIDEO_QUALITY_PRESETS[preset] ?? VIDEO_QUALITY_PRESETS.high;
  for (const node of Object.values(wf)) {
    const cls = (node as { class_type?: string }).class_type ?? '';
    const inputs = (node as { inputs?: Record<string, unknown> }).inputs;
    if (!inputs) continue;
    if (cls.startsWith('MiniMaxH3')) {
      if (typeof inputs.width === 'number') inputs.width = q.width;
      if (typeof inputs.height === 'number') inputs.height = q.height;
    }
    if (cls === 'HyperFlowSigmas' && typeof inputs.steps === 'number') inputs.steps = q.steps;
  }
}

/**
 * 步数按对白自动分档（P0 音频回血 + 提速）：H3 低步数下音频是第一牺牲品（社区实测 6 步以下
 * 明显降级，8 步稳）——prompt 含 <d> 台词标签时步数提到至少 8（音频回血）；纯环境音镜头
 * 降到 4（HyperFlow 官方支持档，无音频压力——纯画面动作提速 1/3）。
 */
export function ensureDialogSteps(wf: Record<string, unknown>, minSteps = 8, silentSteps = 4): void {
  for (const node of Object.values(wf)) {
    const n = node as { class_type?: string; inputs?: Record<string, unknown> };
    if (n.class_type !== 'HyperFlowSigmas' || typeof n.inputs?.steps !== 'number') continue;
    const cur = n.inputs.steps as number;
    if (cur < minSteps) (n.inputs.steps as number) = minSteps;
    else if (cur > silentSteps) (n.inputs.steps as number) = silentSteps;
  }
}

export interface ComfyVideoResult {
  blob: Blob;
  elapsedSec: number;
}

/** 视频生成的额外图输入（决定内置模板：refBlobs→ref2v；lastFrameBlob→flf2v；否则 i2v/t2v） */
export interface VideoExtraInputs {
  /** 尾帧图（flf2v：首尾帧控制） */
  lastFrameBlob?: Blob;
  /** 参考图 1-2 张（ref2v：角色定妆照） */
  refBlobs?: Blob[];
}

/** 已提交的视频任务句柄（持久化到 localStorage 后可跨页面生命周期恢复轮询） */
export interface SubmittedVideoTask {
  base: string;
  promptId: string;
  startedAt: number;
}

/** 视频任务阶段一：上传图 → 注入 → 提交 → 返回任务句柄（执行在 ComfyUI 侧，手机切出/锁屏不影响） */
export async function submitVideoOnComfy(
  cfg: ComfyuiConfig,
  frameBlob: Blob | null,
  prompt: string,
  /** 镜头时长秒（缺省 5s）——换算为帧数注入 <<LENGTH>> */
  durationSec?: number,
  extra?: VideoExtraInputs,
): Promise<SubmittedVideoTask> {
  const base = cfg.url.replace(/\/$/, '');
  // 内存防线：H3 GGUF 8.5G 权重流式加载——RAM 紧张先释放模型缓存（防三链叠加撑爆）
  await ensureComfyHeadroom(base, { ramGb: 10 });
  const placeholders: Record<string, string> = {
    '<<PROMPT>>': prompt,
    '<<LENGTH>>': String(framesForDuration(durationSec ?? 5)),
    '<<SEED>>': String(Math.floor(Math.random() * 2_147_483_647)),
  };
  if (frameBlob) {
    placeholders['<<FRAME>>'] = await uploadImage(base, frameBlob, 'frame.png');
  }
  if (extra?.lastFrameBlob) {
    placeholders['<<LAST_FRAME>>'] = await uploadImage(base, extra.lastFrameBlob, 'last_frame.png');
  }
  if (extra?.refBlobs) {
    for (let i = 0; i < Math.min(extra.refBlobs.length, 2); i += 1) {
      placeholders[`<<REF${i + 1}>>`] = await uploadImage(base, extra.refBlobs[i]!, `ref${i + 1}.png`);
    }
  }
  const mode: VideoWorkflowMode = extra?.refBlobs?.length
    ? 'ref2v'
    : extra?.lastFrameBlob
      ? 'flf2v'
      : frameBlob
        ? 'i2v'
        : 't2v';
  const promptId = await submitWorkflow(base, effectiveVideoWorkflow(cfg, mode), placeholders, (wf) => {
    applyVideoQuality(wf, cfg.videoQuality ?? 'high');
    // 对白镜头步数≥8（音频质量）；纯环境音镜头降 4（官方支持档，无音频压力提速 1/3）
    if (prompt.includes('<d>')) ensureDialogSteps(wf, 8, Infinity);
    else ensureDialogSteps(wf, 0, 4);
  });
  return { base, promptId, startedAt: Date.now() };
}

/** 视频任务阶段二：轮询至完成并下载 mp4 blob（恢复轮询安全——history 幂等，超时从恢复时点起算 20 分钟） */
export async function pollVideoOnComfy(
  task: SubmittedVideoTask,
  onProgress: (p: VideoGenProgress) => void,
): Promise<ComfyVideoResult> {
  const t0 = task.startedAt;
  onProgress({ phase: 'generating', elapsedSec: Math.round((Date.now() - t0) / 1000) });
  const tick = () => onProgress({ phase: 'generating', elapsedSec: Math.round((Date.now() - t0) / 1000) });
  const blob = await pollWorkflow(task.base, task.promptId, 20 * 60 * 1000, tick);
  onProgress({ phase: 'done', elapsedSec: Math.round((Date.now() - t0) / 1000) });
  return { blob, elapsedSec: Math.round((Date.now() - t0) / 1000) };
}

/** 视频完整流程（组合版）：提交 + 轮询。手机端建议改用 submit/poll 拆分版 + localStorage 持久化 */
export async function generateVideoOnComfy(
  cfg: ComfyuiConfig,
  frameBlob: Blob | null,
  prompt: string,
  onProgress: (p: VideoGenProgress) => void,
  durationSec?: number,
  extra?: VideoExtraInputs,
): Promise<ComfyVideoResult> {
  const task = await submitVideoOnComfy(cfg, frameBlob, prompt, durationSec, extra);
  return pollVideoOnComfy(task, onProgress);
}
