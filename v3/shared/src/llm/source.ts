import { z } from 'zod';

/** 文本通道。智谱与 GLM-Image 共用官方密钥。 */
export const sourceSchema = z.enum(['openai', 'claude', 'gemini', 'zhipu']);
export type LlmSource = z.infer<typeof sourceSchema>;
export const ZHIPU_DEFAULT_MODEL = 'glm-4-flash';
