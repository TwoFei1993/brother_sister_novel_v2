import { z } from 'zod';

/** 文本通道。智谱与 GLM-Image 共用官方密钥。 */
export const sourceSchema = z.enum(['openai', 'claude', 'gemini', 'zhipu']);
export type LlmSource = z.infer<typeof sourceSchema>;
export const ZHIPU_DEFAULT_MODEL = 'glm-4-flash';
export const WRITING_MODEL = 'MiniMax-M3.1-Flash';
export const REVIEW_MODEL = 'glm-5.3-flash';

/** 兼容旧作品自定义的同通道审核模型。默认与明确的 GLM 审核均使用智谱密钥。 */
export function reviewer(writer: LlmSource, override?: string) {
  const model = override?.trim() || REVIEW_MODEL;
  const source: LlmSource = /^glm-/i.test(model) ? 'zhipu' : writer;
  return {source, model};
}
