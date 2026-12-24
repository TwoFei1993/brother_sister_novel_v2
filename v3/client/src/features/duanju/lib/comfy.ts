/**
 * 本地 ComfyUI 客户端（视频 + 生图共用，浏览器直连：局域网/Tailscale/frp 地址）
 *
 * 架构：浏览器直连 ComfyUI，产物不经过云端 server；生成完成后经既有回流端点归档
 * （视频 uploadDuanjuVideo / 图片 uploadDuanjuImageFile），自动回流入镜头卡/设定图。
 *
 * 工作流约定（设置页粘贴 API 格式 workflow，提交前全文占位符替换）：
 *   视频 "<<FRAME>>"=分帧图文件名 "<<PROMPT>>"=镜头提示词
 *   生图 "<<PROMPT>>"/"<<WIDTH>>"/"<<HEIGHT>>"/"<<SEED>>"（空模板=用内置 MiniMax-H3-Image 默认）
 *
 * 实现已按工作流类型拆到 ./comfy/ 子目录，本文件只保留原导出接口（纯转发），调用方与测试的 import 路径不变：
 * - types：共享类型（引擎配置 / 画质预设枚举）
 * - config：引擎配置存取与探活
 * - prompt-optimizer：H3 提示词优化器（在线优化 + 本地缓存）
 * - headroom：提交前内存防线（查空闲 / 释放模型缓存）
 * - workflow：通用工作流执行（占位符注入 / 上传 / 提交 / 轮询 / 下载）
 * - video：生视频（模板选择 / 时长换算 / 画质预设 / 步数分档 / 提交与轮询）
 * - upscale：视频超分（SeedVR2）
 * - image：生图（文生图 / 参考通道）
 */
export type { ComfyuiConfig, VideoQualityPreset } from './comfy/types';
export { loadComfyConfig, pingComfy, saveComfyConfig } from './comfy/config';
export { optimizePromptOnComfy, optimizePromptCached } from './comfy/prompt-optimizer';
export type { OptimizedSource } from './comfy/prompt-optimizer';
export { ensureComfyHeadroom } from './comfy/headroom';
export { injectWorkflow, pollWorkflow, submitWorkflow, uploadImage } from './comfy/workflow';
export type { VideoGenProgress } from './comfy/workflow';
export {
  VIDEO_QUALITY_PRESETS,
  applyVideoQuality,
  effectiveVideoWorkflow,
  ensureDialogSteps,
  framesForDuration,
  generateVideoOnComfy,
  pollVideoOnComfy,
  submitVideoOnComfy,
} from './comfy/video';
export type {
  ComfyVideoResult,
  SubmittedVideoTask,
  VideoExtraInputs,
  VideoWorkflowMode,
} from './comfy/video';
export { upscaleVideoOnComfy } from './comfy/upscale';
export type { ComfyUpscaleResult } from './comfy/upscale';
export { effectiveImageWorkflow, generateImageOnComfy } from './comfy/image';
export type { ComfyImageParams } from './comfy/image';
