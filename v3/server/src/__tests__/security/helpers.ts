/**
 * 安全加固测试共用工具：临时数据目录、登录/注册取 cookie、建书与上架
 *
 * DATA_DIR / ACCESS_PASSWORD 每请求实时读 env（与业务代码约定一致），
 * 测试 beforeEach/afterAll 设定即可，无需 mock。
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';

export const AUTHOR_PASSWORD = 'author-pw-security';

/** 建临时数据目录并注入 env；返回 cleanup（afterAll 调用） */
export async function setupDataDir(prefix: string): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  process.env.DATA_DIR = dir;
  process.env.ACCESS_PASSWORD = AUTHOR_PASSWORD;
  return {
    dir,
    cleanup: async () => {
      delete process.env.DATA_DIR;
      delete process.env.ACCESS_PASSWORD;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** 从 Set-Cookie 提取 `token=...`（供后续请求 .set('Cookie', …)） */
export function cookieOf(res: request.Response): string {
  const setCookie = res.headers['set-cookie'];
  const joined = Array.isArray(setCookie) ? setCookie.join('; ') : String(setCookie ?? '');
  const match = /token=([^;]+)/.exec(joined);
  if (!match) throw new Error(`响应未携带 token cookie（status=${res.status}）`);
  return `token=${match[1]}`;
}

/** 作者登录（单密码习惯）→ cookie */
export async function loginAuthor(app: Express): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD });
  if (res.status !== 200) throw new Error(`作者登录失败 status=${res.status}`);
  return cookieOf(res);
}

/** 注册读者（注册响应直接下发登录 cookie）→ cookie */
export async function registerReader(app: Express, username: string, password = 'reader-pass-123'): Promise<string> {
  const res = await request(app).post('/api/auth/register').send({ username, password });
  if (res.status !== 201) throw new Error(`读者注册失败 status=${res.status} ${JSON.stringify(res.body)}`);
  return cookieOf(res);
}

/** 作者建一本小说作品 → workId；extra 透传给 POST /api/works（如 shelfTag） */
export async function createWork(app: Express, authorCookie: string, title = '测试书', extra: Record<string, unknown> = {}): Promise<string> {
  const res = await request(app)
    .post('/api/works')
    .set('Cookie', authorCookie)
    .send({ title, mode: 'novel', genre: 'hunhe', ...extra });
  if (res.status !== 201) throw new Error(`建书失败 status=${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

/** 直接改 work.json（绕过 API，模拟上架等状态）；patch 就地修改后写回 */
export async function patchWorkJson<T extends object>(dir: string, workId: string, patch: (work: T) => void): Promise<T> {
  const file = join(dir, 'works', workId, 'work.json');
  const work = JSON.parse(await readFile(file, 'utf8')) as T;
  patch(work);
  await writeFile(file, JSON.stringify(work, null, 2), 'utf8');
  return work;
}

/** 上架：stats.publishedChapterCount 置为 n（与 listWorks 读者过滤同一判据） */
export async function publishWork(dir: string, workId: string, n = 1): Promise<void> {
  await patchWorkJson<{ stats?: Record<string, number> }>(dir, workId, (w) => {
    w.stats = { ...(w.stats ?? {}), publishedChapterCount: n };
  });
}

/** 一条合法评论体（服务端会覆盖 author） */
export function commentBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'c-1',
    chapterMsgId: 'm-1',
    chapterIndex: 1,
    versionId: 'v-1',
    versionName: 'v1',
    paraIndex: 0,
    quote: '原文片段',
    type: '感悟',
    text: '写得不错',
    createdAt: 1,
    ...overrides,
  };
}
