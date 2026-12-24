/**
 * T5 登录与注册加固：
 * - 无用户名登录（旧单密码习惯）只验作者账号，读者密码不能冒充
 * - 并发注册同名只能成功一个
 * - 登出 clearCookie 的 Secure 判定与签发一致（HTTP 直连部署也清得掉）
 * - ACCESS_PASSWORD 轮换后下一次登录重新对齐
 * - login/register async handler 的异常要转 500（Express 4 不捕获 async rejection，曾会挂死请求）
 * - seedAuthor 的「已对齐」缓存有上限、密码变更即失效
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';
import { AUTHOR_PASSWORD, cookieOf, loginAuthor, registerReader, setupDataDir } from './helpers';
import { createAlignmentGuard } from '../../services/users';

let dir = '';
let cleanup: () => Promise<void> = async () => undefined;
let app: Express;
let originalPassword: string | undefined;

beforeAll(async () => {
  const ctx = await setupDataDir('v3-users-hardening-');
  dir = ctx.dir;
  cleanup = ctx.cleanup;
  originalPassword = process.env.ACCESS_PASSWORD;
});

afterEach(() => {
  process.env.ACCESS_PASSWORD = originalPassword;
  process.env.DATA_DIR = dir;
});

afterAll(async () => {
  await cleanup();
});

describe('无用户名登录只验作者', () => {
  beforeAll(async () => {
    app = createApp();
    await registerReader(app, 'r1', 'r1-pass-xyz'); // 注册一次即可；本组 afterEach 不会清 users.jsonl
  });

  it('不带 username 用读者密码登录 → 401（曾遍历全部账号，读者密码也能登上）', async () => {
    const res = await request(app).post('/api/auth/login').send({ password: 'r1-pass-xyz' });
    expect(res.status).toBe(401);
  });

  it('不带 username 用作者密码 → 200 且 role=author；带 username 的读者登录不受影响', async () => {
    const author = await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD });
    expect(author.status).toBe(200);
    expect(author.body.user.role).toBe('author');
    const reader = await request(app).post('/api/auth/login').send({ username: 'r1', password: 'r1-pass-xyz' });
    expect(reader.status).toBe(200);
    expect(reader.body.user.role).toBe('reader');
  });
});

describe('registerReader 查重与追加在同一把锁内', () => {
  it('10 个并发同名注册：恰好 1 个 201，其余 400 用户名已被占用', async () => {
    app = createApp();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        request(app).post('/api/auth/register').send({ username: 'same-name', password: 'pass-123456', displayName: `u${i}` }),
      ),
    );
    const ok = results.filter((r) => r.status === 201);
    const dup = results.filter((r) => r.status === 400);
    expect(ok).toHaveLength(1);
    expect(dup).toHaveLength(9);
    for (const r of dup) expect(r.body.error).toContain('已被占用');
  });
});

describe('登出 cookie 的 Secure 判定与签发一致', () => {
  const setCookieOf = (res: request.Response): string =>
    Array.isArray(res.headers['set-cookie']) ? res.headers['set-cookie'].join('; ') : String(res.headers['set-cookie'] ?? '');

  it('部署在反代之后（TRUST_PROXY=1）HTTPS 登出：Set-Cookie 带 Secure（与签发同判定，否则浏览器不认这次清除）', async () => {
    process.env.TRUST_PROXY = '1';
    try {
      app = createApp();
      const res = await request(app).post('/api/auth/logout').set('X-Forwarded-Proto', 'https');
      expect(res.status).toBe(200);
      expect(setCookieOf(res)).toContain('Secure');
    } finally {
      delete process.env.TRUST_PROXY;
    }
  });

  it('HTTP 请求登出：Set-Cookie 不带 Secure', async () => {
    app = createApp();
    const res = await request(app).post('/api/auth/logout');
    expect(setCookieOf(res)).not.toContain('Secure');
  });
});

describe('seedAuthor 对齐', () => {
  it('ACCESS_PASSWORD 轮换：下一次登录用旧密码 401、新密码 200', async () => {
    app = createApp();
    const cookie = await loginAuthor(app);
    expect((await request(app).get('/api/auth/check').set('Cookie', cookie)).status).toBe(200);
    process.env.ACCESS_PASSWORD = 'rotated-password';
    expect((await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD })).status).toBe(401);
    const rotated = await request(app).post('/api/auth/login').send({ password: 'rotated-password' });
    expect(rotated.status).toBe(200);
    expect(rotated.body.user.role).toBe('author');
  });

  it('已对齐缓存：同目录同密码命中、密码变更失效、超出上限淘汰最旧条目', () => {
    const guard = createAlignmentGuard(2);
    expect(guard.isAligned('/d1', 'pw1')).toBe(false);
    guard.mark('/d1', 'pw1');
    expect(guard.isAligned('/d1', 'pw1')).toBe(true);
    expect(guard.isAligned('/d1', 'pw2')).toBe(false); // 密码变了 → 需要重新对齐
    guard.mark('/d2', 'pw');
    guard.mark('/d3', 'pw'); // 超出上限 2：最旧的 /d1 被淘汰
    expect(guard.size).toBe(2);
    expect(guard.isAligned('/d1', 'pw1')).toBe(false);
    expect(guard.isAligned('/d3', 'pw')).toBe(true);
  });
});

describe('账号文件被改动后重新核对（「已对齐」缓存按密码 + 文件指纹比对）', () => {
  it('对齐后 users.jsonl 被原地覆盖成不含作者账号的内容：下一次登录重新对齐', async () => {
    // 文件还在、密码没变——只看这两样的话，缓存会一直命中，登录会一直 401 直到重启
    app = createApp();
    process.env.DATA_DIR = dir;
    await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }).expect(200);

    const file = join(dir, 'users.jsonl');
    const impostor = { id: 'x', username: 'x', role: 'reader', salt: 's', hash: 'h', createdAt: 1 };
    await writeFile(file, `${JSON.stringify(impostor)}\n`, 'utf8');

    const again = await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD });
    expect(again.status).toBe(200);
    expect(await readFile(file, 'utf8')).toContain('"author"');
  });

  it('新读者注册后作者账号仍然对得上：只重新核对，不重写作者行', async () => {
    app = createApp();
    process.env.DATA_DIR = dir;
    await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }).expect(200);
    const file = join(dir, 'users.jsonl');
    const before = (await readFile(file, 'utf8')).split('\n').filter((l) => l.trim()).find((l) => JSON.parse(l).id === 'author');
    await request(app).post('/api/auth/register').send({ username: 'later-reader', password: 'pass-123456' }).expect(201);
    await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }).expect(200);
    const after = (await readFile(file, 'utf8')).split('\n').filter((l) => l.trim()).find((l) => JSON.parse(l).id === 'author');
    expect(after).toBe(before);
  });
});

describe('作者的用户名与昵称不给读者占用', () => {
  it('username=author（不分大小写）→ 400；昵称「作者」→ 400；作者的种子对齐不受影响', async () => {
    app = createApp();
    process.env.DATA_DIR = dir;
    expect((await request(app).post('/api/auth/register').send({ username: 'author', password: 'pass-123456' })).status).toBe(400);
    expect((await request(app).post('/api/auth/register').send({ username: 'AUTHOR', password: 'pass-123456' })).status).toBe(400);
    expect((await request(app).post('/api/auth/register').send({ username: 'someone-else', password: 'pass-123456', displayName: '作者' })).status).toBe(400);
    // 正常读者照常能注册
    expect((await request(app).post('/api/auth/register').send({ username: 'normal-reader', password: 'pass-123456', displayName: '作者的小粉丝' })).status).toBe(201);

    await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }).expect(200);
    const lines = (await readFile(join(dir, 'users.jsonl'), 'utf8')).split('\n').filter((l) => l.trim());
    expect(lines.filter((l) => JSON.parse(l).username === 'author')).toHaveLength(1);
  });
});

describe('auth 路由 async handler 错误兜底', () => {
  it('数据目录不可写时 POST /login → 500 人话错误（不是挂死请求）', async () => {
    app = createApp();
    const blocker = join(dir, 'not-a-dir');
    await writeFile(blocker, 'x', 'utf8'); // DATA_DIR 指向普通文件：建目录必然失败
    process.env.DATA_DIR = blocker;
    const res = await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }).timeout(3000);
    expect(res.status).toBe(500);
    expect(res.body.error).toBeTruthy();
  });

  it('数据目录不可写时 POST /register → 500；GET /auth/me 正常路径不受影响', async () => {
    app = createApp();
    const blocker = join(dir, 'not-a-dir-2');
    await writeFile(blocker, 'x', 'utf8');
    process.env.DATA_DIR = blocker;
    const res = await request(app).post('/api/auth/register').send({ username: 'zz', password: 'zz-pass-123' }).timeout(3000);
    expect(res.status).toBe(500);
    process.env.DATA_DIR = dir;
    const cookie = cookieOf(await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }));
    const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
  });
});
