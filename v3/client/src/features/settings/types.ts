/**
 * 设置域类型（对齐 server Task 5/17 契约）：
 * - secrets：PATCH 单独更新通道，GET 只回布尔掩码
 * - llm/test：{ok:true} 或 {ok:false, code}（HTTP 200，错误经 code 表达）
 * - health：tts 四态 ok/down/unset/fail（fail = 服务器上的 config.json 损坏）；
 *   llm 为通道掩码，secrets.json 损坏时整体为 'fail'
 */
import type { LlmSource } from '../../stores/settings';

/** 仅提交有修改的通道，服务端合并。 */
export type SecretsPutBody = Partial<Record<LlmSource, { apiKey: string; baseUrl?: string }>>;

/** GET /api/secrets 响应：通道是否已配置（掩码，不回明文） */
export type SecretsMask = Record<LlmSource, boolean> & { ark?: boolean };

/** POST /api/llm/test 响应 */
export type LlmTestResult = { ok: true } | { ok: false; code: string };

/** GET /api/health 的 tts 字段：ok / down / unset / fail（配置文件损坏） */
export type HealthTts = 'ok' | 'down' | 'unset' | 'fail';

/** GET /api/health 响应（storage/llm 顺带定义，供扩展） */
export interface HealthDto {
  storage: 'ok' | 'fail';
  tts: HealthTts;
  llm: SecretsMask | 'fail';
}

/** GET/PUT /api/config 响应体：唯一定义在 stores/settings.ts（ConfigDto），此处别名 re-export（review #9 去重） */
export type { ConfigDto as AppConfigDto } from '../../stores/settings';

/** LLM 错误码 → 人话（server LlmErrorCode 全集；未知码兜底展示原码） */
export const LLM_ERROR_TEXT: Record<string, string> = {
  LLM_AUTH: '密钥无效或无访问权限',
  LLM_QUOTA: '额度不足或已触发限流',
  LLM_NET: '网络不通或上游服务异常',
  LLM_TIMEOUT: '连接超时，请稍后再试',
  LLM_REJECTED: '请求被上游安全策略拒绝',
  LLM_NOKEY: '该通道尚未配置密钥',
  LLM_UPSTREAM: '上游请求失败',
};

/** 错误码人话：有映射用映射，否则显示原码便于排查 */
export function describeLlmCode(code: string): string {
  return LLM_ERROR_TEXT[code] ?? `未知错误（${code}）`;
}
