/**
 * 本地 ComfyUI 共享类型（从 ../comfy.ts 拆出）：
 * 引擎配置（ComfyuiConfig）与视频画质预设枚举（VideoQualityPreset）——各子模块与原模块共用，单独成文件避免互相引用成环。
 */
export interface ComfyuiConfig {
  /** ComfyUI 基地址（如 http://192.168.1.10:8188） */
  url: string;
  /** API 格式图生视频 workflow（占位符 <<FRAME>> / <<PROMPT>> / <<LENGTH>>；空 = 内置 H3 默认） */
  videoWorkflow: string;
  /** API 格式文生图 workflow（占位符 <<PROMPT>>/<<WIDTH>>/<<HEIGHT>>/<<SEED>>；空 = 内置默认） */
  imageWorkflow: string;
  /** 视频画质预设（缺省 high = 1344×768 / 6 步；standard/draft 换取速度） */
  videoQuality?: VideoQualityPreset;
  /** C1：H3 提示词优化器（AICG3D 插件 /aicg3d/goohai/.../optimize）——注入 <<PROMPT>> 前先过一道六段式结构化 */
  promptOptimizer?: boolean;
}

export type VideoQualityPreset = 'high' | 'standard' | 'draft';
