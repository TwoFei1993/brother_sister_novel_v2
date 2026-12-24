/**
 * 内存固定窗口限流（手写，不新增依赖）
 *
 * 用法：
 *   app.use('/api/auth/login', rateLimit('login'))                  // 按 IP 30 次/分钟
 *   app.use('/api/auth/register', rateLimit('register'))            // 按 IP 20 次/小时
 *   app.use('/api/health', rateLimit('health'))                     // 按 IP 120 次/分钟（探活免登录）
 *   app.use('/api/tts', authRequired, rateLimit('tts'))             // 按登录用户 120 次/分钟
 *   app.use('/api', 读者可达的写请求 → rateLimit('write'))           // 按登录用户 30 次/分钟（发评论、留言板）
 *   （都在 app.ts 装配；限流器在首个请求时才读 env，所以挂在模块级 Router 上也来得及）
 * 「按 IP」取的是 req.ip：是否采信 X-Forwarded-For 由 TRUST_PROXY 决定，默认不采信（见 trust-proxy.ts）。
 *
 * 阈值可用环境变量覆盖：RATE_LIMIT_<NAME>_MAX / RATE_LIMIT_<NAME>_WINDOW_MS（非法值回退默认）。
 * 开关：RATE_LIMIT_DISABLED=1 关闭；=0 强制开启；未设置时 NODE_ENV=test 默认关闭
 * （现有测试大量登录/注册，不能误伤），其他环境开启。
 * 超限返回 429 + Retry-After（秒）+ 人话错误。
 * 内存有界：每个 key 一个 {count, resetAt}；写入时超过 maxEntries 先清过期再淘汰最旧；
 * 另有 unref 的定时清扫兜底（长期没有新请求时也能释放）。
 */
import type { Request, RequestHandler } from 'express';

import { authOf } from './auth';

export interface RateLimitOptions {
  /** 窗口内允许的最大请求数 */
  max: number;
  /** 窗口长度（毫秒） */
  windowMs: number;
  /** 计数键；缺省按 IP */
  keyGenerator?: (req: Request) => string;
  /** 超限提示（人话） */
  message?: string;
  /** 计数条目上限（默认 10000），保证 Map 不无界增长 */
  maxEntries?: number;
  /** 过期清扫间隔（毫秒；默认等于窗口长度） */
  sweepIntervalMs?: number;
  /** 是否启用；关闭时直接放行且不计数（默认启用） */
  enabled?: boolean;
}

export interface RateLimiter {
  handler: RequestHandler;
  /** 当前计数条目数（监控/测试用） */
  readonly size: number;
  /** 生效的阈值（env 覆盖后的最终值） */
  readonly limits: { max: number; windowMs: number };
  /** 停掉清扫定时器并清空计数 */
  dispose(): void;
}

export type RateLimitName = 'login' | 'register' | 'tts' | 'write' | 'health';

interface Bucket {
  count: number;
  resetAt: number;
}

/** 按 IP 计数（req.ip 是否采信 X-Forwarded-For 由 TRUST_PROXY 决定，默认不采信） */
export function ipKey(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/** 按登录用户计数：优先路由层已注入的 req.auth，其次自己只读解析 cookie（挂在 authRequired 之前时用），未登录回退到 IP */
export function userKey(req: Request): string {
  return req.auth?.uid ?? authOf(req)?.uid ?? ipKey(req);
}

/** 默认阈值：听书是逐段合成，正常使用一分钟不超过十几次 */
export const RATE_LIMIT_PRESETS: Record<RateLimitName, RateLimitOptions> = {
  login: { max: 30, windowMs: 60_000, message: '登录尝试过于频繁，请稍后再试' },
  register: { max: 20, windowMs: 3_600_000, message: '注册过于频繁，请稍后再试' },
  tts: { max: 120, windowMs: 60_000, keyGenerator: userKey, message: '合成请求过于频繁，请稍后再试' },
  write: { max: 30, windowMs: 60_000, keyGenerator: userKey, message: '发言过于频繁，请稍后再试' },
  health: { max: 120, windowMs: 60_000, message: '探活过于频繁，请稍后再试' },
};

const DEFAULT_MAX_ENTRIES = 10_000;

export function createRateLimiter(options: RateLimitOptions): RateLimiter {
  const {
    max,
    windowMs,
    keyGenerator = ipKey,
    message = '请求过于频繁，请稍后再试',
    maxEntries = DEFAULT_MAX_ENTRIES,
    sweepIntervalMs = windowMs,
    enabled = true,
  } = options;
  const buckets = new Map<string, Bucket>();

  function sweep(): void {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  // 惰性创建：首个请求才起定时器；unref 不阻止进程退出
  let timer: NodeJS.Timeout | null = null;
  function ensureTimer(): void {
    if (timer !== null) return;
    timer = setInterval(sweep, sweepIntervalMs);
    timer.unref();
  }

  const handler: RequestHandler = (req, res, next) => {
    if (!enabled) {
      next();
      return;
    }
    ensureTimer();
    const key = keyGenerator(req);
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= maxEntries) {
        sweep();
        const oldest = buckets.keys().next().value;
        if (buckets.size >= maxEntries && oldest !== undefined) buckets.delete(oldest);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: message });
      return;
    }
    next();
  };

  return {
    handler,
    get size() {
      return buckets.size;
    },
    get limits() {
      return { max, windowMs };
    },
    dispose() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      buckets.clear();
    },
  };
}

/** 开关：RATE_LIMIT_DISABLED=1 关闭 / =0 强制开启 / 未设置时 NODE_ENV=test 默认关闭 */
export function rateLimitEnabled(): boolean {
  const flag = process.env.RATE_LIMIT_DISABLED;
  if (flag === '1') return false;
  if (flag === '0') return true;
  return process.env.NODE_ENV !== 'test';
}

/** 正整数 env 读取；缺失或非法回退默认 */
function envPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** 按预设名创建限流器：阈值取预设，可被 RATE_LIMIT_<NAME>_MAX / _WINDOW_MS 覆盖，开关见 rateLimitEnabled */
export function rateLimitFromEnv(name: RateLimitName): RateLimiter {
  const preset = RATE_LIMIT_PRESETS[name];
  const prefix = `RATE_LIMIT_${name.toUpperCase()}`;
  return createRateLimiter({
    ...preset,
    max: envPositiveInt(`${prefix}_MAX`, preset.max),
    windowMs: envPositiveInt(`${prefix}_WINDOW_MS`, preset.windowMs),
    enabled: rateLimitEnabled(),
  });
}

/**
 * 仅取中间件（app/tts 路由装配用）。
 * 限流器在首个请求时才创建：阈值与开关在那之后进程内固定——这样挂在模块级 Router 上
 * （ttsRouter 只装配一次）也能读到运行时 env，而不是 import 时的快照。
 */
export function rateLimit(name: RateLimitName): RequestHandler {
  let limiter: RateLimiter | null = null;
  return (req, res, next) => {
    limiter ??= rateLimitFromEnv(name);
    limiter.handler(req, res, next);
  };
}
