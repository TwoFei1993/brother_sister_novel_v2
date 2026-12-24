/**
 * 依赖在途改动的安全收尾用例。
 * 这几项的修复落在尚未提交的文件里——routes/works/works.ts（读者作品详情的未上架 404 与白名单视图、
 * 设置面板保存时保护服务端托管的滚动摘要）与 routes/works/messages.ts（读者读未上架作品的消息流 404），
 * 两个文件都还混着别的在途功能，不能进第一批安全修复；
 * 提交那批在途改动时一并带上这两个文件，本文件自然转绿。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';
import { AUTHOR_PASSWORD, cookieOf, createWork, patchWorkJson, publishWork, registerReader, setupDataDir } from './helpers';

let dir = '';
let cleanup: () => Promise<void> = async () => undefined;
let app: Express;

beforeAll(async () => {
  const ctx = await setupDataDir('v3-security-inflight-');
  dir = ctx.dir;
  cleanup = ctx.cleanup;
});

afterAll(async () => {
  await cleanup();
});

/** 作者私有字段：读者视图里一个都不该出现 */
const AUTHOR_PRIVATE = [
  'rollingSummary',
  'foreshadows',
  'legacyWorldBuilding',
  'variables',
  'memoryHistory',
  'pinnedState',
  'writingPolicy',
  'authorNote',
  'pastedOutline',
  'chapterOutlines',
  'volumeOutlines',
  'characterIds',
  'presetId',
  'bindings',
];

describe('读者 GET 作品详情：未上架 404，已上架只回白名单字段', () => {
  let author = '';
  let reader = '';
  let draftId = '';
  let publishedId = '';

  beforeAll(async () => {
    app = createApp();
    author = await loginAuthor();
    reader = await registerReader(app, 'reader-view');
    draftId = await createWork(app, author, '草稿书');
    publishedId = await createWork(app, author, '上架书', { shelfTag: '连载中' });
    await publishWork(dir, publishedId, 3);
    // 给已上架作品塞满作者私有字段（模拟真实创作后的 work.json）
    await patchWorkJson<Record<string, unknown>>(dir, publishedId, (w) => {
      w.settings = {
        ...(w.settings as object),
        rollingSummary: '前情摘要',
        foreshadows: [{ id: 'f1', desc: '伏笔', plantedAt: 1 }],
        legacyWorldBuilding: '旧世界观',
        variables: { hero: '阿哥' },
        pinnedState: '人物状态',
        writingPolicy: { mode: 'x' },
        authorNote: '作者注',
        pastedOutline: '大纲原文',
        chapterOutlines: [{ index: 1, title: '一', plot: '要点' }],
      };
      w.memoryHistory = [{ chapter: 1, fingerprint: 'fp', characterState: 's', event: 'e' }];
      w.characterIds = ['char-1'];
      w.presetId = 'preset-1';
    });
  });

  it('读者 GET 未上架作品 → 404（listWorks 过滤了，getWork 却原样返回）', async () => {
    await request(app).get(`/api/works/${draftId}`).set('Cookie', reader).expect(404);
  });

  it('读者 GET 已上架作品：不含任何作者私有字段，只保留阅读页用到的字段', async () => {
    const res = await request(app).get(`/api/works/${publishedId}`).set('Cookie', reader).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['genre', 'id', 'mode', 'shelfTag', 'stats', 'title', 'updatedAt', 'voiceMap'].sort());
    expect(res.body).not.toHaveProperty('settings');
    for (const key of AUTHOR_PRIVATE) {
      expect(JSON.stringify(res.body)).not.toContain(`"${key}"`);
    }
    expect(res.body.title).toBe('上架书');
    expect(res.body.shelfTag).toBe('连载中');
    // 统计只有已上架章数：总消息数 / 总章数 / 总字数含草稿，等于透露未上架的写作量
    expect(res.body.stats).toEqual({ publishedChapterCount: 3 });
  });

  it('读者书架里的统计同样只有已上架章数；作者照常拿到全量', async () => {
    await patchWorkJson<{ stats?: Record<string, number> }>(dir, publishedId, (w) => {
      w.stats = { ...(w.stats ?? {}), messageCount: 87, chapterCount: 30, charCount: 123456 };
    });
    const list = await request(app).get('/api/works').set('Cookie', reader).expect(200);
    expect(list.body.map((w: { id: string }) => w.id)).toEqual([publishedId]);
    expect(list.body[0].stats).toEqual({ publishedChapterCount: 3 });
    const full = await request(app).get('/api/works').set('Cookie', author).expect(200);
    expect(full.body[0].stats).toMatchObject({ publishedChapterCount: 3, chapterCount: 30, charCount: 123456 });
  });

  it('作者 GET 同一本作品仍是全量；读未上架的草稿也照常', async () => {
    const res = await request(app).get(`/api/works/${publishedId}`).set('Cookie', author).expect(200);
    expect(res.body.settings.rollingSummary).toBe('前情摘要');
    expect(res.body.settings.foreshadows).toHaveLength(1);
    expect(res.body.memoryHistory).toHaveLength(1);
    expect(res.body.characterIds).toEqual(['char-1']);
    const draft = await request(app).get(`/api/works/${draftId}`).set('Cookie', author).expect(200);
    expect(draft.body.id).toBe(draftId);
  });
});

describe('读者读未上架作品的消息流', () => {
  it('未上架 → 404；上架后 → 200；作者不受影响', async () => {
    app = createApp();
    const author = await loginAuthor();
    const reader = await registerReader(app, 'reader-inflight');
    const workId = await createWork(app, author, '未上架的书');

    const before = await request(app).get(`/api/works/${workId}/messages`).set('Cookie', reader);
    expect(before.status).toBe(404);

    await publishWork(dir, workId, 1);

    await request(app).get(`/api/works/${workId}/messages`).set('Cookie', reader).expect(200);
    await request(app).get(`/api/works/${workId}/messages`).set('Cookie', author).expect(200);
  });
});

describe('设置面板保存不覆盖服务端托管的滚动摘要', () => {
  it('PATCH 带着旧快照提交 settings：滚动摘要保留磁盘上的最新值，其余字段以提交的为准', async () => {
    app = createApp();
    const author = await loginAuthor();
    const workId = await createWork(app, author, '有摘要的书');
    const got = await request(app).get(`/api/works/${workId}`).set('Cookie', author).expect(200);

    // 模拟生成通道的自动写：直接改 work.json，不动 revision
    await patchWorkJson<{ settings: Record<string, unknown> }>(dir, workId, (w) => {
      w.settings = { ...w.settings, rollingSummary: '服务端写入的新摘要', summaryUpTo: 7 };
    });

    const stale = {
      ...got.body.settings,
      rollingSummary: '面板打开时看到的旧摘要',
      summaryUpTo: 0,
      desiredChapterCount: 99,
    };
    const res = await request(app)
      .patch(`/api/works/${workId}`)
      .set('Cookie', author)
      .send({ revision: got.body.revision, settings: stale })
      .expect(200);

    expect(res.body.settings.rollingSummary).toBe('服务端写入的新摘要');
    expect(res.body.settings.summaryUpTo).toBe(7);
    expect(res.body.settings.desiredChapterCount).toBe(99); // 用户改的字段照常生效
  });

  it('PATCH 不带 settings 时一切不动', async () => {
    app = createApp();
    const author = await loginAuthor();
    const workId = await createWork(app, author, '只改书名');
    const got = await request(app).get(`/api/works/${workId}`).set('Cookie', author).expect(200);
    const res = await request(app)
      .patch(`/api/works/${workId}`)
      .set('Cookie', author)
      .send({ revision: got.body.revision, title: '新名字' })
      .expect(200);
    expect(res.body.title).toBe('新名字');
    expect(res.body.settings).toEqual(got.body.settings);
  });
});

describe('读者消息流：先筛出已上架章节，再按窗口切片', () => {
  it('上架章之后还有 60 条指令 / 草稿：读者的默认窗口里仍拿得到那一章（先切尾部再筛的话一条都不剩）', async () => {
    app = createApp();
    const author = await loginAuthor();
    const reader = await registerReader(app, 'reader-window');
    const workId = await createWork(app, author, '上架之后还有草稿的书');
    await publishWork(dir, workId, 1);
    const base = { name: '用户', createdAt: 1, swipes: [], swipeId: 0, extra: {} };
    const lines = [
      JSON.stringify({ ...base, id: 'ch1', role: 'assistant', name: '小说家', content: '第一章正文', chapter: { index: 1, title: '一', publishedVersionId: 'v1' } }),
    ];
    for (let i = 0; i < 60; i += 1) lines.push(JSON.stringify({ ...base, id: `u${i}`, role: 'user', content: `指令 ${i}` }));
    await writeFile(join(dir, 'works', workId, 'messages.jsonl'), `${lines.join('\n')}\n`, 'utf8');

    const res = await request(app).get(`/api/works/${workId}/messages`).set('Cookie', reader).expect(200);
    expect(res.body.messages.map((m: { id: string }) => m.id)).toEqual(['ch1']);
    expect(res.body.hasMore).toBe(false);
    // 作者照常：尾部窗口的 50 条原样返回
    const full = await request(app).get(`/api/works/${workId}/messages`).set('Cookie', author).expect(200);
    expect(full.body.messages).toHaveLength(50);
    expect(full.body.hasMore).toBe(true);
  });
});

async function loginAuthor(): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD });
  if (res.status !== 200) throw new Error(`作者登录失败 status=${res.status}`);
  return cookieOf(res);
}
