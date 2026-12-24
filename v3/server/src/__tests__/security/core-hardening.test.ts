/**
 * T8 core 组错误兜底与安全响应头：
 * - PUT /config 锁内读盘、按顶层键合并（整文件覆盖会抹掉 globalVariables）
 * - /health 免鉴权：config.json / secrets.json 损坏时探针降级为失败，不挂死、不让进程退出
 * - config GET/PUT 的异常转 500（不挂死）
 * - 三个低风险安全头：nosniff / DENY / strict-origin-when-cross-origin
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';
import { AUTHOR_PASSWORD, cookieOf, setupDataDir } from './helpers';

let dir = '';
let cleanup: () => Promise<void> = async () => undefined;
let app: Express;
let cookie = '';

beforeAll(async () => {
  const ctx = await setupDataDir('v3-core-hardening-');
  dir = ctx.dir;
  cleanup = ctx.cleanup;
});

afterEach(async () => {
  process.env.DATA_DIR = dir;
  await rm(join(dir, 'config.json'), { force: true });
  await rm(join(dir, 'secrets.json'), { force: true });
});

afterAll(async () => {
  await cleanup();
});

const configOf = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));

describe('PUT /config 按顶层键合并', () => {
  it('只提交 globalVariables 时保留磁盘上的 ttsBaseUrl；提交的顶层键整体替换、不做深层合并', async () => {
    app = createApp();
    cookie = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
    await request(app).put('/api/config').set('Cookie', cookie).send({ ttsBaseUrl: 'http://127.0.0.1:59999', globalVariables: { a: 1, b: 2 } }).expect(200);

    await request(app).put('/api/config').set('Cookie', cookie).send({ globalVariables: { a: 9 } }).expect(200);
    expect(await configOf()).toEqual({ ttsBaseUrl: 'http://127.0.0.1:59999', globalVariables: { a: 9 } });
    const res = await request(app).get('/api/config').set('Cookie', cookie).expect(200);
    expect(res.body).toEqual({ ttsBaseUrl: 'http://127.0.0.1:59999', globalVariables: { a: 9 } });
  });

  it('只提交 ttsBaseUrl 时保留磁盘上的 globalVariables', async () => {
    app = createApp();
    cookie = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
    await request(app).put('/api/config').set('Cookie', cookie).send({ globalVariables: { keep: 'me' } }).expect(200);
    await request(app).put('/api/config').set('Cookie', cookie).send({ ttsBaseUrl: 'http://127.0.0.1:59998' }).expect(200);
    expect(await configOf()).toEqual({ ttsBaseUrl: 'http://127.0.0.1:59998', globalVariables: { keep: 'me' } });
  });

  it('磁盘上没有 config.json 时 PUT 仍正常落盘', async () => {
    app = createApp();
    cookie = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
    await request(app).put('/api/config').set('Cookie', cookie).send({ globalVariables: { x: 1 } }).expect(200);
    expect(await configOf()).toEqual({ globalVariables: { x: 1 } });
  });
});

describe('/health 在配置文件损坏时不崩（作者登录态）', () => {
  beforeEach(async () => {
    app = createApp();
    cookie = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
  });

  it('config.json 非法 JSON → 200，tts 探针降级为 fail', async () => {
    await writeFile(join(dir, 'config.json'), '{ not json', 'utf8');
    const res = await request(app).get('/api/health').set('Cookie', cookie).timeout(3000).expect(200);
    expect(res.body.storage).toBe('ok');
    expect(res.body.tts).toBe('fail');
    expect(res.body.llm).toEqual({ openai: false, gemini: false, claude: false, zhipu: false, ark: false });
  });

  it('secrets.json 非法 JSON → 200，llm 探针降级为 fail，tts 探针照常', async () => {
    await writeFile(join(dir, 'secrets.json'), '<<<broken', 'utf8');
    const res = await request(app).get('/api/health').set('Cookie', cookie).timeout(3000).expect(200);
    expect(res.body.llm).toBe('fail');
    expect(res.body.tts).toBe('unset');
  });

  it('两份都坏 → 两个探针都 fail，进程不退出（后续请求照常）', async () => {
    await writeFile(join(dir, 'config.json'), 'x', 'utf8');
    await writeFile(join(dir, 'secrets.json'), 'y', 'utf8');
    const first = await request(app).get('/api/health').set('Cookie', cookie).timeout(3000).expect(200);
    expect(first.body.tts).toBe('fail');
    expect(first.body.llm).toBe('fail');
    await request(app).get('/api/ping').expect(200);
  });
});

describe('/health 分级：TTS 探针与密钥掩码只给作者', () => {
  it('未登录：只回 storage，不触发对外请求、不回密钥配置情况', async () => {
    app = createApp();
    let outbound = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      outbound += 1;
      return new Response('x');
    }) as typeof fetch;
    try {
      // 配一个 TTS 地址并写入一条通道密钥：未登录的探活不该碰这两样
      await writeFile(join(dir, 'config.json'), JSON.stringify({ ttsBaseUrl: 'http://127.0.0.1:59999' }), 'utf8');
      await writeFile(join(dir, 'secrets.json'), JSON.stringify({ openai: { apiKey: 'sk-x' } }), 'utf8');
      const res = await request(app).get('/api/health').timeout(3000).expect(200);
      expect(res.body).toEqual({ storage: 'ok' });
      expect(outbound).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('作者登录态：三项探针齐全', async () => {
    app = createApp();
    const author = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
    const res = await request(app).get('/api/health').set('Cookie', author).timeout(3000).expect(200);
    expect(res.body.storage).toBe('ok');
    expect(res.body.llm).toEqual({ openai: false, gemini: false, claude: false, zhipu: false, ark: false });
  });
});

describe('config 路由错误兜底', () => {
  it('数据目录不可写时 PUT /config → 500 人话错误（不是挂死）', async () => {
    app = createApp();
    cookie = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
    const blocker = join(dir, 'blocker');
    await writeFile(blocker, 'x', 'utf8');
    process.env.DATA_DIR = join(blocker, 'nested'); // 父级是普通文件：建目录必然失败
    const res = await request(app).put('/api/config').set('Cookie', cookie).send({ ttsBaseUrl: 'http://x' }).timeout(3000);
    expect(res.status).toBe(500);
    expect(res.body.error).toBeTruthy();
  });
});

describe('安全响应头', () => {
  it('API 响应带 nosniff / DENY / strict-origin-when-cross-origin，不带 CSP', async () => {
    const res = await request(createApp()).get('/api/health').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['content-security-policy']).toBeUndefined();
  });
});
