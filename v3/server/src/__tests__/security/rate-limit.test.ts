/**
 * T6 内存固定窗口限流（无新依赖）：
 * - 单测：小阈值直接建限流器，第 N+1 次 429 + Retry-After；窗口过期后恢复；按 uid 计数；条目有上限
 * - app 级：NODE_ENV=test 默认关闭（不误伤现有测试）；RATE_LIMIT_DISABLED=0 显式开启后真实路由 429
 */
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

import { createApp } from '../../app';
import { createRateLimiter, rateLimitEnabled, rateLimitFromEnv, userKey } from '../../middleware/rate-limit';
import { commentBody, createWork, loginAuthor, publishWork, registerReader, setupDataDir } from './helpers';

const HOST = '10.0.0.';
const hit = (app: Express, path = '/', ip?: string, cookie?: string): request.Test => {
  let t = request(app).get(path);
  if (ip) t = t.set('X-Forwarded-For', ip);
  if (cookie) t = t.set('Cookie', cookie);
  return t;
};

/** 挂限流器的小 app：trust proxy=1 让 req.ip 取 X-Forwarded-For（与主应用同配置）；
 *  带 `token=<uid>` cookie 时注入 req.auth（模拟 authRequired 之后的状态，供按 uid 计数） */
function tinyApp(limiter: { handler: express.RequestHandler }): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use((req, _res, next) => {
    const m = /token=([\w-]+)/.exec(req.headers.cookie ?? '');
    if (m) req.auth = { uid: m[1], role: 'reader' };
    next();
  });
  app.use(limiter.handler);
  app.get('/', (_req, res) => res.json({ ok: true }));
  return app;
}

const disposers: Array<() => void> = [];
afterAll(() => {
  for (const d of disposers) d();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('限流器单测', () => {
  it('第 max+1 次 → 429，带 Retry-After 与人话错误；窗口过期后恢复', async () => {
    const limiter = createRateLimiter({ max: 3, windowMs: 250, message: '太频繁了' });
    disposers.push(limiter.dispose);
    const app = tinyApp(limiter);
    for (let i = 0; i < 3; i += 1) await hit(app, '/', `${HOST}1`).expect(200);
    const blocked = await hit(app, '/', `${HOST}1`).expect(429);
    expect(blocked.body.error).toBe('太频繁了');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    await hit(app, '/', `${HOST}2`).expect(200); // 别的 IP 不受影响
    await new Promise((r) => setTimeout(r, 320));
    await hit(app, '/', `${HOST}1`).expect(200); // 窗口已过
  });

  it('keyGenerator 按 uid 计数：同一用户换 IP 仍累计，不同用户互不影响', async () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 60_000, keyGenerator: userKey });
    disposers.push(limiter.dispose);
    const app = tinyApp(limiter);
    await hit(app, '/', `${HOST}1`, 'token=a').expect(200);
    await hit(app, '/', `${HOST}2`, 'token=a').expect(200);
    await hit(app, '/', `${HOST}3`, 'token=a').expect(429);
    await hit(app, '/', `${HOST}1`, 'token=b').expect(200);
  });

  it('计数条目有上限：超出的 key 淘汰最旧条目，Map 不会无界增长', async () => {
    const limiter = createRateLimiter({ max: 100, windowMs: 60_000, maxEntries: 3 });
    disposers.push(limiter.dispose);
    const app = tinyApp(limiter);
    for (let i = 1; i <= 5; i += 1) await hit(app, '/', `${HOST}${i}`).expect(200);
    expect(limiter.size).toBeLessThanOrEqual(3);
  });

  it('过期条目会被清理：窗口过后 size 归零', async () => {
    const limiter = createRateLimiter({ max: 1, windowMs: 100, sweepIntervalMs: 50 });
    disposers.push(limiter.dispose);
    const app = tinyApp(limiter);
    await hit(app, '/', `${HOST}9`).expect(200);
    expect(limiter.size).toBe(1);
    await new Promise((r) => setTimeout(r, 400));
    expect(limiter.size).toBe(0);
  });
});

describe('开关与阈值读取', () => {
  it('NODE_ENV=test 默认关闭；RATE_LIMIT_DISABLED=0 显式开启；=1 强制关闭', () => {
    delete process.env.RATE_LIMIT_DISABLED;
    vi.stubEnv('NODE_ENV', 'test');
    expect(rateLimitEnabled()).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(rateLimitEnabled()).toBe(true);
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    expect(rateLimitEnabled()).toBe(true);
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RATE_LIMIT_DISABLED', '1');
    expect(rateLimitEnabled()).toBe(false);
  });

  it('阈值可用环境变量覆盖：非法值回退默认', () => {
    const base = rateLimitFromEnv('login');
    disposers.push(base.dispose);
    expect(base.limits).toEqual({ max: 30, windowMs: 60_000 }); // 预设：30 次/分钟
    expect(rateLimitFromEnv('register').limits).toEqual({ max: 20, windowMs: 3_600_000 }); // 预设：20 次/小时
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '5');
    vi.stubEnv('RATE_LIMIT_LOGIN_WINDOW_MS', '2000');
    const overridden = rateLimitFromEnv('login');
    disposers.push(overridden.dispose);
    expect(overridden.limits).toEqual({ max: 5, windowMs: 2000 });
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', 'abc');
    vi.stubEnv('RATE_LIMIT_LOGIN_WINDOW_MS', '-1');
    const invalid = rateLimitFromEnv('login');
    disposers.push(invalid.dispose);
    expect(invalid.limits).toEqual({ max: 30, windowMs: 60_000 });
  });
});

describe('app 级：真实路由限流', () => {
  let cleanup: () => Promise<void> = async () => undefined;
  let dir = '';

  beforeAll(async () => {
    const ctx = await setupDataDir('v3-rate-limit-');
    dir = ctx.dir;
    cleanup = ctx.cleanup;
  });
  afterAll(async () => {
    await cleanup();
  });

  it('NODE_ENV=test 且未显式开启：登录连打 35 次也不 429（现有测试大量登录注册不被误伤）', async () => {
    delete process.env.RATE_LIMIT_DISABLED;
    const app = createApp();
    const statuses = new Set<number>();
    for (let i = 0; i < 35; i += 1) {
      statuses.add((await request(app).post('/api/auth/login').send({ password: 'wrong-password' })).status);
    }
    expect(statuses.has(429)).toBe(false);
  });

  it('显式开启后 POST /api/auth/login 按 IP：第 4 次 429（阈值 3/分钟）', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3');
    const app = createApp();
    for (let i = 0; i < 3; i += 1) await request(app).post('/api/auth/login').send({ password: 'wrong' }).expect(401);
    const blocked = await request(app).post('/api/auth/login').send({ password: 'author-pw-security' }).expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(60);
    expect(blocked.body.error).toContain('频繁');
    await request(app).get('/api/health').expect(200); // 其他接口不受影响
  });

  it('不信任代理（默认，容器端口直连）：每次换一个伪造的 X-Forwarded-For 也绕不过登录限流', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3');
    vi.stubEnv('TRUST_PROXY', '');
    const app = createApp();
    for (let i = 0; i < 3; i += 1) {
      await request(app).post('/api/auth/login').set('X-Forwarded-For', `203.0.113.${i}`).send({ password: 'wrong' }).expect(401);
    }
    // 第 4 次再换一个「IP」：以前无条件信任一跳，请求头说了算，可以一直打下去
    await request(app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.99').send({ password: 'wrong' }).expect(429);
  });

  it('TRUST_PROXY=1（部署在反代之后）：按 X-Forwarded-For 里的客户端地址计数，别的客户端不受影响', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3');
    vi.stubEnv('TRUST_PROXY', '1');
    const app = createApp();
    for (let i = 0; i < 3; i += 1) {
      await request(app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.7').send({ password: 'wrong' }).expect(401);
    }
    await request(app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.7').send({ password: 'wrong' }).expect(429);
    await request(app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.8').send({ password: 'wrong' }).expect(401);
  });

  it('显式开启后读者可达的写请求（发评论）按登录用户：第 3 次 429（阈值 2），另一用户不受影响，读不计数', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_WRITE_MAX', '2');
    process.env.DATA_DIR = dir;
    const app = createApp();
    const author = await loginAuthor(app);
    const reader = await registerReader(app, 'write-reader');
    const workId = await createWork(app, author);
    await publishWork(dir, workId);
    const post = (cookie: string, id: string): request.Test =>
      request(app).post(`/api/works/${workId}/comments`).set('Cookie', cookie).send(commentBody({ id }));

    await post(reader, 'w-1').expect(200);
    await post(reader, 'w-2').expect(200);
    const blocked = await post(reader, 'w-3').expect(429);
    expect(blocked.body.error).toContain('发言过于频繁');
    await post(author, 'w-a1').expect(200); // 作者是另一个用户
    await request(app).get(`/api/works/${workId}/comments`).set('Cookie', reader).expect(200); // 读不算写
  });

  it('显式开启后未登录也能打到的探活按 IP：第 3 次 429（阈值 2）', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_HEALTH_MAX', '2');
    process.env.DATA_DIR = dir;
    const app = createApp();
    await request(app).get('/api/health').expect(200);
    await request(app).get('/api/health').expect(200);
    await request(app).get('/api/health').expect(429);
  });

  it('显式开启后 POST /api/auth/register 按小时计：第 3 次 429 且 Retry-After 为小时级', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_REGISTER_MAX', '2');
    const app = createApp();
    await request(app).post('/api/auth/register').send({ username: 'u1', password: 'pass-123456' }).expect(201);
    await request(app).post('/api/auth/register').send({ username: 'u2', password: 'pass-123456' }).expect(201);
    const blocked = await request(app).post('/api/auth/register').send({ username: 'u3', password: 'pass-123456' }).expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(3000);
  });

  it('显式开启后 POST /api/tts/minimax 按登录用户：第 3 次 429（阈值 2），另一用户不受影响', async () => {
    vi.stubEnv('RATE_LIMIT_DISABLED', '0');
    vi.stubEnv('RATE_LIMIT_TTS_MAX', '2');
    const app = createApp();
    const author = await loginAuthor(app);
    const reader = await registerReader(app, 'tts-reader');
    const synth = (cookie: string): request.Test =>
      request(app).post('/api/tts/minimax').set('Cookie', cookie).send({ text: '测试', voiceId: 'female-shaonv' });
    await synth(reader).expect(503); // 无密钥环境：权限已放行，配置层报 503
    await synth(reader).expect(503);
    await synth(reader).expect(429);
    await synth(author).expect(503);
    await request(app).post('/api/tts/minimax').send({ text: 'x', voiceId: 'v' }).expect(401); // 未登录仍先 401
  });

  it('RATE_LIMIT_DISABLED=1 强制关闭（即便 NODE_ENV=production）', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RATE_LIMIT_DISABLED', '1');
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '1');
    const app = createApp();
    await request(app).post('/api/auth/login').send({ password: 'wrong' }).expect(401);
    await request(app).post('/api/auth/login').send({ password: 'wrong' }).expect(401);
  });
});
