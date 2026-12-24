/**
 * T4 评论归属：
 * - 服务端用登录态覆盖 author（客户端自填的 uid/name 一律作废）
 * - POST 更新已存在评论：只有原评论作者本人或作者可改，其他读者 403；新建不限
 * - 读者 GET 未上架作品的评论 → 404
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';
import { commentBody, createWork, loginAuthor, publishWork, registerReader, setupDataDir } from './helpers';

let dir = '';
let cleanup: () => Promise<void> = async () => undefined;
let app: Express;
let authorCookie = '';
let readerA = '';
let readerB = '';
let readerAId = '';
let workId = '';
let draftId = '';

async function readComments(): Promise<Array<Record<string, unknown>>> {
  const raw = await readFile(join(dir, 'works', workId, 'comments.jsonl'), 'utf8');
  return raw.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Record<string, unknown>);
}

const post = (cookie: string, body: Record<string, unknown>): request.Test =>
  request(app).post(`/api/works/${workId}/comments`).set('Cookie', cookie).send(body);

beforeAll(async () => {
  const ctx = await setupDataDir('v3-comments-own-');
  dir = ctx.dir;
  cleanup = ctx.cleanup;
  app = createApp();
  authorCookie = await loginAuthor(app);
  readerA = await registerReader(app, 'alice');
  readerB = await registerReader(app, 'bob');
  const me = await request(app).get('/api/auth/me').set('Cookie', readerA);
  readerAId = me.body.user.id as string;
  workId = await createWork(app, authorCookie, '上架书');
  await publishWork(dir, workId);
  draftId = await createWork(app, authorCookie, '草稿书');
});

afterAll(async () => {
  await cleanup();
});

describe('author 由服务端覆盖', () => {
  it('读者伪造 author=作者 → 落盘与回读都是读者自己的 uid 与名字', async () => {
    await post(readerA, commentBody({ id: 'c-fake', author: { uid: 'author', name: '作者' } })).expect(200);
    const stored = (await readComments()).find((c) => c.id === 'c-fake');
    expect(stored?.author).toEqual({ uid: readerAId, name: 'alice' });
    const res = await request(app).get(`/api/works/${workId}/comments`).set('Cookie', readerA).expect(200);
    expect(res.body.comments[0].author).toEqual({ uid: readerAId, name: 'alice' });
  });

  it('作者发评论：author 是作者账号（displayName=作者）', async () => {
    await post(authorCookie, commentBody({ id: 'c-author' })).expect(200);
    const stored = (await readComments()).find((c) => c.id === 'c-author');
    expect(stored?.author).toEqual({ uid: 'author', name: '作者' });
  });
});

describe('POST 更新已存在评论的归属校验', () => {
  it('另一读者改他人评论 → 403，内容未被改写', async () => {
    await post(readerB, commentBody({ id: 'c-fake', text: '被篡改' })).expect(403);
    const stored = (await readComments()).find((c) => c.id === 'c-fake');
    expect(stored?.text).toBe('写得不错');
  });

  it('原评论作者本人改自己的评论 → 200', async () => {
    await post(readerA, commentBody({ id: 'c-fake', text: '本人修改' })).expect(200);
    const stored = (await readComments()).find((c) => c.id === 'c-fake');
    expect(stored?.text).toBe('本人修改');
    expect(stored?.author).toEqual({ uid: readerAId, name: 'alice' });
  });

  it('作者可改任何读者的评论 → 200', async () => {
    await post(authorCookie, commentBody({ id: 'c-fake', text: '作者修改' })).expect(200);
    const stored = (await readComments()).find((c) => c.id === 'c-fake');
    expect(stored?.text).toBe('作者修改');
  });

  it('旧数据评论（无 author，视为作者本人）：读者改 → 403，作者改 → 200', async () => {
    const { appendFile } = await import('node:fs/promises');
    const file = join(dir, 'works', workId, 'comments.jsonl');
    const legacy = commentBody({ id: 'c-legacy' });
    delete legacy.author;
    await appendFile(file, `${JSON.stringify(legacy)}\n`, 'utf8');
    await post(readerB, commentBody({ id: 'c-legacy', text: '读者想改旧评论' })).expect(403);
    await post(authorCookie, commentBody({ id: 'c-legacy', text: '作者改旧评论' })).expect(200);
  });

  it('新建评论不限：任何读者都能新增', async () => {
    await post(readerB, commentBody({ id: 'c-bob-new', text: 'bob 的新评论' })).expect(200);
    const stored = (await readComments()).find((c) => c.id === 'c-bob-new');
    expect(stored?.text).toBe('bob 的新评论');
  });
});

describe('评论长度上限（接口对任何注册读者开放，单条不能没有上限）', () => {
  it('正文超过 2000 字 → 400；引用原文超过 500 字 → 400；恰好到上限可以', async () => {
    const before = (await readComments()).length;
    expect((await post(readerA, commentBody({ id: 'c-long-text', text: '长'.repeat(2001) }))).status).toBe(400);
    expect((await post(readerA, commentBody({ id: 'c-long-quote', quote: '引'.repeat(501) }))).status).toBe(400);
    expect((await post(readerA, commentBody({ id: 'c-at-limit', text: '好'.repeat(2000) }))).status).toBe(200);
    expect((await readComments()).length).toBe(before + 1);
  });
});

describe('GET 评论的上架判定', () => {
  it('读者 GET 未上架作品的评论 → 404', async () => {
    await request(app).get(`/api/works/${draftId}/comments`).set('Cookie', readerA).expect(404);
  });

  it('作者 GET 未上架作品的评论仍 200（作者不受上架限制）', async () => {
    await request(app).get(`/api/works/${draftId}/comments`).set('Cookie', authorCookie).expect(200);
  });
});
