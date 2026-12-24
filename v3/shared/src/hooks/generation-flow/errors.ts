/**
 * 生成流错误模型（自 shared/src/hooks/generation-flow.ts 拆出）：
 * - GenerationError：统一错误形状（code + message）
 * - toGenerationError：错误统一转义（SSE error 帧对象 / ApiError 结构判断 / AbortError / 未知 Error）
 * - GenerationFlowError：流程内部错误包装（携带已转义的 GenerationError 上抛）
 */
export interface GenerationError {
  code: string;
  message: string;
}

/** 错误统一转义：SSE error 帧对象 / ApiError（结构判断）/ AbortError / 未知 Error */
export function toGenerationError(err: unknown): GenerationError {
  if (err instanceof Error && 'status' in err && 'code' in err) {
    // ApiError 形状（结构判断替代 instanceof——shared 不依赖 client api 层；code 为 string 才采信）
    const code = err.code;
    return { code: typeof code === 'string' ? code : 'unknown', message: err.message };
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError') return { code: 'aborted', message: '已停止生成' };
    return { code: 'unknown', message: err.message || '未知错误' };
  }
  if (typeof err === 'object' && err !== null) {
    const e = err as { code?: unknown; message?: unknown };
    if (typeof e.code === 'string') {
      return { code: e.code, message: typeof e.message === 'string' ? e.message : '生成失败' };
    }
  }
  return { code: 'unknown', message: '生成失败' };
}

/** 流程内部错误包装：携带已转义的 GenerationError 上抛（区别于原始异常） */
export class GenerationFlowError extends Error {
  constructor(readonly ge: GenerationError) {
    super(ge.message);
    this.name = 'GenerationFlowError';
  }
}
