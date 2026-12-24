// 真实模型可选调用通道（OpenAI 兼容 /chat/completions）
// 安全约束：
//  - 默认离线；必须同时满足「命令行 --online」与「环境变量 EVAL_ONLINE=1」才会发真实请求
//  - 单轮调用量硬上限（默认 3，最大 10），超限直接拒绝，不发请求
//  - 凭据只从环境变量读取，任何输出/错误信息一律经 redact() 脱敏

export interface ProviderConfig {
  /** OpenAI 兼容根地址，如 https://api.example.com/v1 */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 单轮评测最多发起的真实请求数（硬上限） */
  maxCalls: number;
  timeoutMs: number;
}

export interface ProviderResolution {
  ok: boolean;
  config?: ProviderConfig;
  /** 拒绝原因（已脱敏，不含密钥） */
  reason?: string;
}

export interface ProviderCallResult {
  ok: boolean;
  text?: string;
  /** 失败原因（已脱敏） */
  error?: string;
}

export interface ProviderEnv {
  EVAL_ONLINE?: string;
  EVAL_API_BASE?: string;
  EVAL_API_KEY?: string;
  EVAL_MODEL?: string;
  EVAL_MAX_CALLS?: string;
  EVAL_TIMEOUT_MS?: string;
}

export const DEFAULT_MAX_CALLS = 3;
export const HARD_MAX_CALLS = 10;
const DEFAULT_TIMEOUT_MS = 120_000;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const ONLINE_DISABLED_REASON = '未启用在线模式：需要命令行 --online 且环境变量 EVAL_ONLINE=1（默认离线，不产生任何费用）';

/** 从环境变量解析在线配置；任何一项不满足都拒绝并说明原因 */
export function resolveProviderConfig(env: ProviderEnv): ProviderResolution {
  if (env.EVAL_ONLINE !== '1' && env.EVAL_ONLINE !== 'true') {
    return { ok: false, reason: ONLINE_DISABLED_REASON };
  }
  const missing: string[] = [];
  if (!env.EVAL_API_BASE) missing.push('EVAL_API_BASE');
  if (!env.EVAL_API_KEY) missing.push('EVAL_API_KEY');
  if (!env.EVAL_MODEL) missing.push('EVAL_MODEL');
  if (missing.length > 0) {
    return { ok: false, reason: `EVAL_ONLINE 已开启，但缺少环境变量：${missing.join('、')}` };
  }
  const parsedMax = Number.parseInt(env.EVAL_MAX_CALLS ?? '', 10);
  const maxCalls = Number.isFinite(parsedMax) && parsedMax > 0 ? Math.min(parsedMax, HARD_MAX_CALLS) : DEFAULT_MAX_CALLS;
  const parsedTimeout = Number.parseInt(env.EVAL_TIMEOUT_MS ?? '', 10);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS;
  return {
    ok: true,
    config: {
      baseUrl: env.EVAL_API_BASE!.replace(/\/+$/, ''),
      apiKey: env.EVAL_API_KEY!,
      model: env.EVAL_MODEL!,
      maxCalls,
      timeoutMs,
    },
  };
}

/** 错误信息脱敏：把密钥字面量替换为 ***，防止凭据经异常消息/日志外泄 */
export function redact(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s.length >= 4) out = out.split(s).join('***');
  }
  return out;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
}

export interface OnlineProvider {
  /** 发起一次补全；超出 maxCalls 时拒绝且不发请求 */
  complete(prompt: string, maxChars: number): Promise<ProviderCallResult>;
  /** 已发起的真实请求数 */
  callsUsed(): number;
  /** 剩余可用调用数 */
  callsRemaining(): number;
  readonly model: string;
}

export function createProvider(config: ProviderConfig, fetchImpl: FetchLike = fetch): OnlineProvider {
  let used = 0;
  const secrets: readonly string[] = [config.apiKey];
  return {
    model: config.model,
    callsUsed: () => used,
    callsRemaining: () => Math.max(0, config.maxCalls - used),
    async complete(prompt: string, maxChars: number): Promise<ProviderCallResult> {
      if (used >= config.maxCalls) {
        return { ok: false, error: `已达单轮调用上限 ${config.maxCalls} 次，停止发起真实请求` };
      }
      used += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);
      try {
        const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
          method: 'POST', redirect: 'error',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({
            model: config.model,
            max_tokens: maxChars,
            temperature: 0.7,
            messages: [
              { role: 'system', content: '你是小说写作模型，只输出正文，不要任何解释、前后缀或元话语。' },
              { role: 'user', content: prompt },
            ],
          }),
        });
        if (!res.ok) {
          return { ok: false, error: 'HTTP ' + res.status };
        }
        const data = (await res.json()) as ChatCompletionResponse;
        const content = data.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || content.length === 0) {
          return { ok: false, error: '响应中没有 choices[0].message.content' };
        }
        return { ok: true, text: content };
      } catch (err) {
        const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        return { ok: false, error: redact(`请求失败：${msg}`, secrets) };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
