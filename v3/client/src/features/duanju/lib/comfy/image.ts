/**
 * 本地生图工作流（从 ../comfy.ts 拆出）：文生图（MiniMax-H3-Image 默认模板）与分镜参考通道
 * （定妆照 + 可选正面全身 / 场景图，双参考 / 三参考模板；提示词里的「图N」注入前改写成 Picture N）。
 */
import {
  MINIMAX_H3_IMAGE_T2I_WORKFLOW,
  MINIMAX_H3_IMAGE_EDIT_WORKFLOW,
  MINIMAX_H3_IMAGE_EDIT_TRI_WORKFLOW,
} from '../comfyDefaultWorkflow';
import { ensureComfyHeadroom } from './headroom';
import type { ComfyuiConfig } from './types';
import { runWorkflow, uploadImage } from './workflow';

/** 生图实际生效的 workflow 文本（用户自定义优先，空则内置默认） */
export function effectiveImageWorkflow(cfg: ComfyuiConfig): string {
  return cfg.imageWorkflow.trim() || MINIMAX_H3_IMAGE_T2I_WORKFLOW;
}

export interface ComfyImageParams {
  prompt: string;
  width: number;
  height: number;
  /** 随机 seed——重roll 出新图；固定则同提示词复现同图 */
  seed: number;
  /** 参考图 blob（分镜参考生图通道）：上传 ComfyUI 后注入 <<REF>>；传值时走 Qwen-Edit-2511 workflow */
  refBlob?: Blob;
  /** 正面全身单图 blob（可选，三参考档）：注入 <<BODY_REF>>（image2）——身体/服装与定妆照一致；传入即用三参考模板 */
  bodyRefBlob?: Blob;
  /** 场景图 blob（可选，分镜参考通道）：注入 <<SCENE_REF>>——与定妆照双重锁定，跨帧场景一致（双参考档 image2 / 三参考档 image3） */
  sceneRefBlob?: Blob;
  /** 指定 workflow（默认 MiniMax-H3-Image 文生图；'qwen-edit-2511' = 分镜参考通道——枚举名保留历史值，引擎已切 H3） */
  workflow?: 'qwen-edit-2511';
}

/** 生图完整流程：注入提示词/尺寸/seed → 提交 → 轮询 → 下载 png blob（H3-Image 每张 1.5–8 分钟，15 分钟兜底） */
export async function generateImageOnComfy(cfg: ComfyuiConfig, params: ComfyImageParams): Promise<Blob> {
  const base = cfg.url.replace(/\/$/, '');
  if (params.workflow === 'qwen-edit-2511') {
    if (!params.refBlob) throw new Error('参考生图缺少定妆照（refBlob）');
    // 内存防线：H3 int8 主模型 21G + nvfp4 编码器 15.7G 流式换页（磁盘空间不足时页面文件无法扩容即崩）
    // RAM 余量不足先释放缓存（分镜批量重roll 时高频触发）
    await ensureComfyHeadroom(base, { ramGb: 16 });
    const refName = await uploadImage(base, params.refBlob, 'ref.png');
    // H3 的参考图按「Picture n」序号引用（提示词生成层保留中文「图1」措辞，注入前改写）
    const prompt = params.prompt.replace(/图([0-9]+)/g, 'Picture $1');
    const placeholders: Record<string, string> = {
      '<<PROMPT>>': prompt,
      '<<REF>>': refName,
      '<<SEED>>': String(params.seed),
    };
    if (params.bodyRefBlob) {
      placeholders['<<BODY_REF>>'] = await uploadImage(base, params.bodyRefBlob, 'body-ref.png');
    }
    if (params.sceneRefBlob) {
      placeholders['<<SCENE_REF>>'] = await uploadImage(base, params.sceneRefBlob, 'scene-ref.png');
    }
    // 有正面全身 → 三参考模板（脸+身体+场景）；存量角色无正面图回退双参考
    return runWorkflow(
      base,
      params.bodyRefBlob ? MINIMAX_H3_IMAGE_EDIT_TRI_WORKFLOW : MINIMAX_H3_IMAGE_EDIT_WORKFLOW,
      placeholders,
      15 * 60 * 1000,
    );
  }
  // H3 一张 1.5-8 分钟 + 引擎排队/冷加载余量：5 分钟兜底在排队场景必然超时，提到 15 分钟（参考通道同值）
  return runWorkflow(base, effectiveImageWorkflow(cfg), {
    '<<PROMPT>>': params.prompt,
    '<<WIDTH>>': String(params.width),
    '<<HEIGHT>>': String(params.height),
    '<<SEED>>': String(params.seed),
  }, 15 * 60 * 1000);
}
