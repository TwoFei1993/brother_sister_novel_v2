/**
 * 生成流纯函数内核（useGenerate 的可测层，设计 §9.1 重试 / §9.2 继续语义 / §4.2 消息构造）
 *
 * - shouldRetry / retryDelayMs / sleep：网络类错误自动重试（指数退避 ≤2 次）
 * - buildContinueDirective：§9.2 继续语义（半成品尾部作续写指令）
 * - buildChapterMessage / appendSwipe：§4.2 消息构造（入库幂等负载）
 * - toGenerationError：错误统一转义（SSE 帧 / ApiError / AbortError / 未知）
 *
 * 不依赖 React、store 与 api 层，全部可单测。编排辅助见 generation-pipeline.ts。
 * （自 client/src/hooks/generation-flow.ts 同构下沉：uuid 复用 shared/message 的
 *  randomUUIDSafe（同三级兜底逻辑）；ApiError instanceof 改 ApiError 形状的结构判断——
 *  本模块在 shared 内不得依赖 client api 层。）
 *
 * 实现按职责拆在 ./generation-flow/ 下（errors / retry / truncation / chapter-plan /
 * message-versions），本文件只做 re-export，导出面不变。
 */
export * from './generation-flow/errors';
export * from './generation-flow/retry';
export * from './generation-flow/truncation';
export * from './generation-flow/chapter-plan';
export * from './generation-flow/message-versions';
