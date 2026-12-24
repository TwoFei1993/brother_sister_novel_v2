/**
 * 生成流编排辅助（novel/chat 共用管线层，设计 §5.1 / §3.2 / §9.2）
 * loadAssembleAssets → buildMacroEnv → scanAndAssemble（总装+预算校验）→ 持久化（persistMessage / persistVariables）。
 * novel 入库收束已迁至服务端 services/novel-gen/（finalize.ts）；chat 收束见 features/chat/chat-flow.ts。
 * 允许依赖 api 层与 store（getState）；不含 React hook。兜底预设与预算规划（EMPTY_PRESET/
 * planContext/守卫与 hint 构造/FittedPrompt 等）见 context-plan.ts（本模块 re-export 兼容）。
 *
 * 实现按职责拆在 ./generation-pipeline/ 下（assets 资产加载 / assemble 组装 / persist 持久化），
 * 本文件只做 re-export，导出面不变。
 */

// ---- 上下文规划层公开面（迁移兼容 re-export：全部调用方仍从本模块导入）----
export {
  EMPTY_PRESET, SCAN_SETTINGS, buildChatMainPrompt, buildFallbackPreset,
  novelGuardPlan, planContext, summarizeDropped, withNovelOutputGuard,
} from './context-plan';
// 类型公开面（规范回补迁出至 context-plan；re-export 保持调用方兼容）
export type { AssembleTail, FittedPrompt } from './context-plan';

export * from './generation-pipeline/assets';
export * from './generation-pipeline/assemble';
export * from './generation-pipeline/persist';
