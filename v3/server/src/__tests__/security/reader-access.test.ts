/**
 * 读者访问边界（默认拒绝 + 显式白名单）与读者视图收口：
 *
 * T1 守卫白名单：/config、/secrets、/migrate、/items、/duanju-assets 等创作域接口对读者一律 403；
 *    读者可达的只剩 书架/作品详情/消息流/评论读写/听书/留言板/config(GET 只回 ttsBaseUrl)。
 * T2 读者视图：未上架作品 404；已上架作品只回白名单字段，作者私有字段一个都不外泄；作者仍全量。
 * T3 /data-assets 只服务位图：.json/.svg 直接 404，.png 正常。
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';
import { isReaderReachable } from '../../middleware/reader-access';
import { createWork, loginAuthor, patchWorkJson, publishWork, registerReader, setupDataDir } from './helpers';

let dir = '';
let cleanup: () => Promise<void> = async () => undefined;
let app: Express;
let authorCookie = '';
let readerCookie = '';
let publishedId = ''; // 已上架
// 「读者 GET 作品详情：未上架 404 / 已上架白名单视图」的修复落在 routes/works/works.ts（混着别的在途改动），
// 对应的用例（原 T2 组）在 with-inflight.test.ts

const comment = {
  id: 'c-r1',
  chapterMsgId: 'm-1',
  chapterIndex: 1,
  versionId: 'v-1',
  versionName: 'v1',
  paraIndex: 0,
  quote: '原文',
  type: '感悟',
  text: '好',
  createdAt: 1,
};

beforeAll(async () => {
  const ctx = await setupDataDir('v3-reader-access-');
  dir = ctx.dir;
  cleanup = ctx.cleanup;
  app = createApp();
  authorCookie = await loginAuthor(app);
  readerCookie = await registerReader(app, 'reader-a');
  publishedId = await createWork(app, authorCookie, '上架书', { shelfTag: '连载中' });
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
  // /data-assets 用：角色卡 <id>.json（私有提示词）与底图同目录
  const charactersDir = join(dir, 'characters');
  await mkdir(charactersDir, { recursive: true });
  const pngId = '7df82bb0-e488-422d-ac74-27b3e57e7536';
  const seraphina = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../resources/builtin/characters/default_Seraphina.png');
  await copyFile(seraphina, join(charactersDir, `${pngId}.png`));
  await writeFile(join(charactersDir, `${pngId}.json`), JSON.stringify({ id: pngId, description: 'PRIVATE PROMPT' }));
  await writeFile(join(charactersDir, 'evil.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
});

afterAll(async () => {
  await cleanup();
});

const get = (path: string, cookie = readerCookie): request.Test => request(app).get(path).set('Cookie', cookie);

describe('读者白名单表（isReaderReachable）', () => {
  it.each([
    ['POST', '/auth/login', true, '登录'],
    ['POST', '/auth/register', true, '注册'],
    ['POST', '/auth/logout', true, '登出'],
    ['GET', '/auth/me', true, '当前用户（路由内 authRequired）'],
    ['GET', '/health', true, '探活'],
    ['GET', '/config', true, '运行配置（只回 ttsBaseUrl）'],
    ['GET', '/config/', true, '尾斜杠与 Express 非严格路由一致'],
    ['POST', '/community', true, '留言板发帖'],
    ['DELETE', '/community/c1', true, '留言板删除（路由内限本人/作者）'],
    ['POST', '/tts/minimax', true, '听书合成'],
    ['GET', '/works', true, '书架'],
    ['GET', '/works/w1', true, '作品详情（读者视图）'],
    ['GET', '/works/w1/messages', true, '消息流'],
    ['GET', '/works/w1/comments', true, '评论读'],
    ['POST', '/works/w1/comments', true, '评论写'],
    ['GET', '/works/', true, '尾斜杠归一后等价 /works'],
    ['POST', '/health', false, '非 GET 的 health 不放行'],
    ['PUT', '/config', false, '改配置仅作者'],
    ['PATCH', '/config', false, '改配置仅作者'],
    ['GET', '/secrets', false, '密钥掩码仅作者'],
    ['PUT', '/secrets/zhipu', false, '写密钥仅作者'],
    ['POST', '/migrate/novel-history', false, '迁移仅作者'],
    ['GET', '/items', false, '物品道具仅作者'],
    ['GET', '/duanju-assets/characters', false, '短剧资产仅作者'],
    ['GET', '/characters', false, '角色卡仅作者'],
    ['GET', '/io/characters/export', false, '导出仅作者'],
    ['POST', '/llm/generate', false, '生成代理仅作者'],
    ['POST', '/works', false, '建书仅作者'],
    ['PATCH', '/works/w1', false, '改书仅作者'],
    ['DELETE', '/works/w1', false, '删书仅作者'],
    ['DELETE', '/works/w1/comments/c1', true, '删除评论（路由内校验归属：本人或作者）'],
    ['DELETE', '/works/w1/comments', false, '删评论必须精确到 /:cid'],
    ['POST', '/works/w1/messages', false, '写消息流仅作者'],
    ['PATCH', '/works/w1/messages/m1', false, '改单条消息仅作者'],
    ['GET', '/works/w1/duanju/project', false, '短剧项目仅作者'],
    ['GET', '/works/w1/messages-private', false, 'messages 必须是完整路径段'],
    ['GET', '/ttsx/minimax', false, '前缀必须到路径段边界'],
  ] as const)('%s %s → %s（%s）', (method, path, expected, _note) => {
    expect(isReaderReachable(method, path)).toBe(expected);
  });
});

describe('T1 读者白名单：创作域接口默认拒绝', () => {
  it('读者 GET /config → 200，只回 ttsBaseUrl，不含 globalVariables', async () => {
    await request(app).put('/api/config').set('Cookie', authorCookie).send({ ttsBaseUrl: 'http://127.0.0.1:59999', globalVariables: { secret: 'x' } }).expect(200);
    const res = await get('/api/config').expect(200);
    expect(res.body.ttsBaseUrl).toBe('http://127.0.0.1:59999');
    expect(res.body).not.toHaveProperty('globalVariables');
  });

  it('读者 PUT /config → 403（coreRouter 曾挂在作者守卫之前，读者可改运行配置）', async () => {
    await request(app).put('/api/config').set('Cookie', readerCookie).send({ ttsBaseUrl: 'http://evil' }).expect(403);
  });

  it('读者 GET/PUT/PATCH /secrets → 403（密钥掩码与写入都只给作者）', async () => {
    await get('/api/secrets').expect(403);
    await request(app).put('/api/secrets').set('Cookie', readerCookie).send({ openai: { apiKey: 'sk-x' } }).expect(403);
    await request(app).patch('/api/secrets').set('Cookie', readerCookie).send({ zhipu: { apiKey: 'z' } }).expect(403);
  });

  it('读者 POST /migrate/novel-history → 403（迁移会直接落盘作品）', async () => {
    await request(app).post('/api/migrate/novel-history').set('Cookie', readerCookie).send([]).expect(403);
  });

  it('读者 GET /items、/duanju-assets/characters → 403（前缀黑名单漏登记，曾对读者可读）', async () => {
    await get('/api/items').expect(403);
    await get('/api/duanju-assets/characters').expect(403);
  });

  it('读者 PATCH /works/:id → 403（写操作作者专属）', async () => {
    await request(app).patch(`/api/works/${publishedId}`).set('Cookie', readerCookie).send({ revision: 1, title: 'x' }).expect(403);
  });

  it('读者可达：GET /works、GET /works/:id/messages、GET|POST /works/:id/comments、GET /community', async () => {
    const list = await get('/api/works').expect(200);
    expect(list.body.map((w: { id: string }) => w.id)).toEqual([publishedId]); // 未上架的不在书架
    await get(`/api/works/${publishedId}/messages`).expect(200);
    await get(`/api/works/${publishedId}/comments`).expect(200);
    await request(app).post(`/api/works/${publishedId}/comments`).set('Cookie', readerCookie).send(comment).expect(200);
    await get('/api/community').expect(200);
  });

  it('读者删自己发的评论 → 200；删别人的评论 → 403（归属在路由内校验；曾对所有评论都显示删除按钮却只能得 403）', async () => {
    // 本用例自包含：自己发、自己删，不依赖前一条用例留下的评论
    await request(app).post(`/api/works/${publishedId}/comments`).set('Cookie', readerCookie).send({ ...comment, id: 'c-mine' }).expect(200);
    await request(app).delete(`/api/works/${publishedId}/comments/c-mine`).set('Cookie', readerCookie).expect(200);
    await request(app).delete(`/api/works/${publishedId}/comments/c-mine`).set('Cookie', readerCookie).expect(404); // 已删

    await request(app).post(`/api/works/${publishedId}/comments`).set('Cookie', authorCookie).send({ ...comment, id: 'c-author' }).expect(200);
    await request(app).delete(`/api/works/${publishedId}/comments/c-author`).set('Cookie', readerCookie).expect(403);
    // 作者可删任何评论
    await request(app).delete(`/api/works/${publishedId}/comments/c-author`).set('Cookie', authorCookie).expect(200);
  });
  // 「读者拿到的统计只有已上架章数」的修复在 works.ts 的 listWorks，对应用例在 with-inflight.test.ts

  it('未登录 GET /health 仍免鉴权 200；作者 PUT /config 仍 200', async () => {
    await request(app).get('/api/health').expect(200);
    await request(app).put('/api/config').set('Cookie', authorCookie).send({ globalVariables: { k: 'v' } }).expect(200);
  });
});

describe('T3 /data-assets 只服务位图', () => {
  const pngId = '7df82bb0-e488-422d-ac74-27b3e57e7536';

  it('.png → 200 image/png', async () => {
    const res = await request(app).get(`/data-assets/${pngId}.png`).expect(200);
    expect(res.headers['content-type']).toBe('image/png');
  });

  it('.json → 404，响应任何位置不含私有提示词', async () => {
    const res = await request(app).get(`/data-assets/${pngId}.json`).expect(404);
    expect(res.text).not.toContain('PRIVATE PROMPT');
  });

  it('.svg → 404（可执行脚本，不在放行名单）', async () => {
    await request(app).get('/data-assets/evil.svg').expect(404);
  });
});
