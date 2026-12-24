/**
 * 分镜环节 prompt 库（共识 D7/D8 / 资料第 5-6 课；A3/A4 升级 2026-11-14）
 *
 * - buildStoryboardMessages：AI 按集拆镜头（输出 Shot[] JSON，含四格画面描述 + 段末状态）
 * - parseStoryboard：容错解析 + 角色/场景名 → id 映射
 * - validateStoryboardIssues：拆镜头结果机检（时长带宽/否定式/字数——纯规则零成本）
 * - buildGridPrompt：四宫格生图 prompt 组装器（外观锚点∪场景∪画风∪四格）
 * 视频提示词在 prompts-video.ts（即梦版 + 本地 H3 v2）
 *
 * 实现已按主题拆到 ./prompts-storyboard/ 子目录，本文件只保留原导出接口（纯转发），
 * 调用方与测试的 import 路径不变：
 * - breakdown：AI 拆镜头（系统提示词 / 消息组装 / 容错解析）
 * - validate：拆镜头结果机检
 * - grid-prompt：四宫格生图 prompt
 * - frame-refs：帧参考图路由（定妆照 / 全身图 / 场景图选路）
 * - frame-prompt：单帧生图 prompt 与人物一致性辅助行
 * - review：LLM 八项证据审查
 */
export { buildStoryboardMessages, parseStoryboard } from './prompts-storyboard/breakdown';
export { validateStoryboardIssues } from './prompts-storyboard/validate';
export { buildGridPrompt } from './prompts-storyboard/grid-prompt';
export {
  frameRefImage,
  frameSceneImage,
  frameBodyRefImage,
  charPoseImage,
  charFacing,
  charRouteRef,
  planFrameRefs,
} from './prompts-storyboard/frame-refs';
export type { FrameRefMode, FrameRefPlan } from './prompts-storyboard/frame-refs';
export {
  activeStates,
  propAnchorLine,
  episodeIndexOf,
  positiveTabooNotes,
  expressionLine,
  buildFramePrompt,
} from './prompts-storyboard/frame-prompt';
export { buildReviewMessages, parseReviewOutput } from './prompts-storyboard/review';
export type { ReviewIssue } from './prompts-storyboard/review';
