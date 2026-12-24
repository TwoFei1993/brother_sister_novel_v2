/**
 * T7 请求日志脱敏与保留期：
 * - 自定义 req 序列化器只保留 method/url/remoteAddress，cookie/authorization 等请求头不落日志
 * - url 中敏感参数名（token/key/password…）打码
 * - 启动时清理超过 LOG_RETENTION_DAYS 天的 server-*.log（0=不清理；非 server- 前缀与无法解析的不动）
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import request from 'supertest';

import { createApp } from '../../app';
import { cleanupOldLogs, logger, redactUrl, reqSerializer } from '../../middleware/logger';

afterEach(async () => {
  delete process.env.LOG_DIR;
  logger.flush();
});

describe('req 序列化器', () => {
  it('只保留 method/url/remoteAddress，不含请求头', () => {
    const req = {
      method: 'POST',
      url: '/api/auth/login?token=abc&u=1',
      remoteAddress: '::ffff:127.0.0.1',
      headers: { cookie: 'token=SECRET-TOKEN-VALUE', authorization: 'Bearer SECRET-KEY' },
    } as unknown as IncomingMessage;
    const out = reqSerializer(req) as Record<string, unknown>;
    expect(out).toEqual({ method: 'POST', url: '/api/auth/login?token=[REDACTED]&u=1', remoteAddress: '::ffff:127.0.0.1' });
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(out).not.toHaveProperty('headers');
  });

  it('redactUrl：敏感参数名打码，其余原样；无 query 原样返回', () => {
    expect(redactUrl('/api/x?api_key=k1&q=ok&password=p&signature=s')).toBe('/api/x?api_key=[REDACTED]&q=ok&password=[REDACTED]&signature=[REDACTED]');
    expect(redactUrl('/api/x')).toBe('/api/x');
    expect(redactUrl('')).toBe('');
  });
});

describe('app 级：日志行不含 cookie', () => {
  it('带登录 cookie 的请求落盘后，日志文件任何一行都不含 cookie 值与 cookie/authorization 字样', async () => {
    const logDir = await mkdtemp(join(tmpdir(), 'v3-logger-'));
    process.env.LOG_DIR = logDir;
    process.env.DATA_DIR = join(logDir, 'data');
    try {
      const app = createApp();
      await request(app)
        .get('/api/auth/check')
        .set('Cookie', 'token=SECRET-TOKEN-VALUE')
        .set('Authorization', 'Bearer SECRET-KEY')
        .expect(401);
      await new Promise<void>((resolve, reject) => logger.flush((err) => (err ? reject(err) : resolve())));
      const files = await readdir(logDir);
      const lines = (await Promise.all(files.filter((f) => f.endsWith('.log')).map((f) => readFile(join(logDir, f), 'utf8')))).join('\n');
      expect(lines).toContain('/api/auth/check');
      expect(lines).not.toContain('SECRET-TOKEN-VALUE');
      expect(lines).not.toContain('SECRET-KEY');
      expect(lines.toLowerCase()).not.toContain('cookie');
      expect(lines.toLowerCase()).not.toContain('authorization');
    } finally {
      await rm(logDir, { recursive: true, force: true });
      delete process.env.DATA_DIR;
    }
  });

  it('登录响应的 Set-Cookie 里是登录 token：落盘的日志任何一行都不含它（只脱敏请求侧时它会从响应侧漏出去）', async () => {
    const logDir = await mkdtemp(join(tmpdir(), 'v3-logger-res-'));
    process.env.LOG_DIR = logDir;
    process.env.DATA_DIR = join(logDir, 'data');
    process.env.ACCESS_PASSWORD = 'logger-res-password';
    try {
      const app = createApp();
      const res = await request(app).post('/api/auth/login').send({ password: 'logger-res-password' }).expect(200);
      const setCookie = String(res.headers['set-cookie'] ?? '');
      const token = /token=([^;]+)/.exec(setCookie)?.[1];
      expect(token).toBeTruthy();
      await new Promise<void>((resolve, reject) => logger.flush((err) => (err ? reject(err) : resolve())));
      const files = await readdir(logDir);
      const lines = (await Promise.all(files.filter((f) => f.endsWith('.log')).map((f) => readFile(join(logDir, f), 'utf8')))).join('\n');
      expect(lines).toContain('/api/auth/login');
      expect(lines).toContain('"res":{"statusCode":200}');
      expect(lines).not.toContain(token!);
      expect(lines.toLowerCase()).not.toContain('set-cookie');
    } finally {
      await rm(logDir, { recursive: true, force: true });
      delete process.env.DATA_DIR;
      delete process.env.ACCESS_PASSWORD;
    }
  });
});

describe('cleanupOldLogs 保留期清理', () => {
  const stamp = (d: Date): string =>
    `server-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.log`;
  const daysAgo = (n: number): Date => new Date(Date.now() - n * 86_400_000);

  it('retention=30：删 40 天前与很久以前的，保留 5 天前、今天、非 server- 前缀与无法解析的', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v3-log-retention-'));
    const names = ['server-20200101.log', stamp(daysAgo(40)), stamp(daysAgo(5)), stamp(daysAgo(0)), 'other-20200101.log', 'server-bad.log', 'notes.txt'];
    await Promise.all(names.map((n) => writeFile(join(dir, n), 'x', 'utf8')));
    const removed = await cleanupOldLogs(dir, 30);
    expect(removed.sort()).toEqual(['server-20200101.log', stamp(daysAgo(40))].sort());
    expect((await readdir(dir)).sort()).toEqual([stamp(daysAgo(5)), stamp(daysAgo(0)), 'notes.txt', 'other-20200101.log', 'server-bad.log'].sort());
    await rm(dir, { recursive: true, force: true });
  });

  it('retention=0 表示不清理', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'v3-log-retention-0-'));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'server-20200101.log'), 'x', 'utf8');
    expect(await cleanupOldLogs(dir, 0)).toEqual([]);
    expect(await readdir(dir)).toEqual(['server-20200101.log']);
    await rm(dir, { recursive: true, force: true });
  });

  it('目录不存在时静默返回空', async () => {
    expect(await cleanupOldLogs(join(tmpdir(), 'v3-not-exist-' + Date.now()), 30)).toEqual([]);
  });
});
