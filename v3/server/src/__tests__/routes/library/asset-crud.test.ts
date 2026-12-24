// R4/R5：资产 CRUD 的读-改-写串行化、删除级联、引用核对容错、列表跳过损坏；风格资产双 UUID。
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { signToken } from '../../../middleware/auth';
import { libraryDir } from '../../../routes/library/crud';
import * as store from '../../../storage/store';
import { characterBody, makeApp } from './library-setup';
import type { Work } from '@shared/work';

const authed = () => ({ Cookie: `token=${signToken()}` });
let root: string;

/** 作品的最小合法形状（引用核对只读 id 数组） */
function workOf(id: string, characterIds: string[]): Work {
  return {
    id, revision: 1, title: `书 ${id}`, mode: 'novel', genre: 'g',
    characterIds, worldbookIds: [], factionIds: [], itemIds: [], presetId: '', regexScriptIds: [],
    settings: {} as Work['settings'], voiceMap: {}, stats: { messageCount: 0, chapterCount: 0, charCount: 0 },
    createdAt: 1, updatedAt: 1,
  };
}

async function createCharacter(app: Express, name = '删除测试卡'): Promise<string> {
  const res = await request(app).post('/api/characters').set(authed())
    .send({ ...characterBody, name, card: { ...characterBody.card, data: { ...characterBody.card.data, name } } });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

/** 让对 file 的每次读取在真正读完之后停住，直到 release()（模拟读-改-写被别的事件插队） */
async function gateReadsOf(file: string): Promise<() => void> {
  const actual = store.readJson.bind(store);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  vi.spyOn(store, 'readJson').mockImplementation((async (f: string) => {
    const result = await actual<unknown>(f);
    if (f === file) await gate;
    return result;
  }) as typeof store.readJson);
  return release;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-asset-crud-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('DELETE 角色卡级联清理同名 .png 头像底图', async () => {
  const app = makeApp();
  const id = await createCharacter(app);
  await writeFile(join(libraryDir('characters'), `${id}.png`), Buffer.from('png'));
  expect(existsSync(join(libraryDir('characters'), `${id}.png`))).toBe(true);
  const res = await request(app).delete(`/api/characters/${id}`).set(authed());
  expect(res.status).toBe(204);
  expect(existsSync(join(libraryDir('characters'), `${id}.json`))).toBe(false);
  expect(existsSync(join(libraryDir('characters'), `${id}.png`))).toBe(false);
});

it('DELETE 短剧角色资产级联清理 duanju-assets/files/<type>/<id>/ 图片目录', async () => {
  const app = makeApp();
  const id = '11111111-1111-4111-8111-111111111111';
  await store.writeJsonAtomic(join(libraryDir('duanju-assets/characters'), `${id}.json`), { id, name: '甲', profile: '', sheetImages: [], updatedAt: 1 });
  const files = join(root, 'duanju-assets', 'files', 'characters', id);
  await mkdir(files, { recursive: true });
  await writeFile(join(files, 'a.png'), 'png');
  const res = await request(app).delete(`/api/duanju-assets/characters/${id}`).set(authed());
  expect(res.status).toBe(204);
  expect(existsSync(join(libraryDir('duanju-assets/characters'), `${id}.json`))).toBe(false);
  expect(existsSync(files)).toBe(false);
});

it('某本书的 work.json 损坏时 DELETE 拒绝并说明是哪本书，资产保留（不静默跳过）', async () => {
  const app = makeApp();
  const id = await createCharacter(app);
  await mkdir(join(root, 'works', 'broken-book'), { recursive: true });
  await writeFile(join(root, 'works', 'broken-book', 'work.json'), '{"id":"broken-book","title":');
  const res = await request(app).delete(`/api/characters/${id}`).set(authed());
  expect(res.status).toBe(409);
  expect(res.body.error).toContain('broken-book');
  expect(res.body.error).toContain('引用');
  expect(existsSync(join(libraryDir('characters'), `${id}.json`))).toBe(true);
});

it('仍有作品引用的资产照旧 409；解除绑定后可删', async () => {
  const app = makeApp();
  const id = await createCharacter(app);
  await store.writeJsonAtomic(join(root, 'works', 'book-a', 'work.json'), workOf('book-a', [id]));
  expect((await request(app).delete(`/api/characters/${id}`).set(authed())).status).toBe(409);
  await store.writeJsonAtomic(join(root, 'works', 'book-a', 'work.json'), workOf('book-a', []));
  expect((await request(app).delete(`/api/characters/${id}`).set(authed())).status).toBe(204);
});

it('资产列表遇到损坏的单个文件跳过并照常返回其余', async () => {
  const app = makeApp();
  const good = await createCharacter(app, '好卡');
  await writeFile(join(libraryDir('characters'), 'broken.json'), '{not json');
  const res = await request(app).get('/api/characters').set(authed());
  expect(res.status).toBe(200);
  expect(res.body.map((x: { id: string }) => x.id)).toEqual([good]);
});

it('PATCH 读到之后被 DELETE 删掉：PATCH 与 DELETE 同锁串行，资产不会写回复活', async () => {
  const app = makeApp();
  const id = await createCharacter(app);
  const file = join(libraryDir('characters'), `${id}.json`);
  const release = await gateReadsOf(file);
  const patch = request(app).patch(`/api/characters/${id}`).set(authed()).send({ name: '改名' });
  const del = request(app).delete(`/api/characters/${id}`).set(authed());
  await new Promise((r) => setTimeout(r, 20));
  release();
  const [p, d] = await Promise.all([patch, del]);
  // PATCH 先完成（它读到的是删除前的卡），DELETE 排在它之后执行——最终文件必须不存在
  expect([p.status, d.status]).toEqual([200, 204]);
  expect(existsSync(file)).toBe(false);
});

it('POST 空卡自愈与 PATCH 同锁串行：升级写入的内容与作者同时保存的修改都保留', async () => {
  const app = makeApp();
  const id = await createCharacter(app, '空卡');
  const file = join(libraryDir('characters'), `${id}.json`);
  const raw = await store.readJson<{ card: { data: { description: string } } }>(file);
  raw!.card.data.description = '';
  await store.writeJsonAtomic(file, raw);
  const release = await gateReadsOf(file);
  const upgrade = request(app).post('/api/characters').set(authed()).send({
    ...characterBody, name: '空卡',
    card: { ...characterBody.card, data: { ...characterBody.card.data, name: '空卡', description: '批量导入的完整设定' } },
  });
  const patch = request(app).patch(`/api/characters/${id}`).set(authed()).send({ bio: '作者手改的小传' });
  await new Promise((r) => setTimeout(r, 20));
  release();
  await Promise.all([upgrade, patch]);
  const final = await store.readJson<{ bio?: string; card: { data: { description: string } } }>(file);
  expect(final!.card.data.description).toBe('批量导入的完整设定');
  expect(final!.bio).toBe('作者手改的小传');
});

// ---------- R5：风格资产双 UUID ----------

it('导入的风格资产能按返回的 id 读到、改到、删到', async () => {
  const app = makeApp();
  const du = join(root, 'works', 'w1', 'duanju');
  await mkdir(du, { recursive: true });
  await store.writeJsonAtomic(join(du, 'project.json'), { revision: 1, title: '仙侠剧', style: '水墨', visualSignature: '留白', characters: [], scenes: [], episodes: [], shots: [] });
  const imported = await request(app).post('/api/duanju-assets/import-from/w1').set(authed()).send({ type: 'styles' });
  expect(imported.status).toBe(200);
  const dir = libraryDir('duanju-assets/styles');
  const [fileName] = await readdir(dir);
  const id = fileName!.replace(/\.json$/, '');
  const got = await request(app).get(`/api/duanju-assets/styles/${id}`).set(authed());
  expect(got.status).toBe(200);
  expect(got.body.id).toBe(id);
  const patched = await request(app).patch(`/api/duanju-assets/styles/${id}`).set(authed()).send({ name: '水墨改' });
  expect(patched.status).toBe(200);
  expect((await request(app).delete(`/api/duanju-assets/styles/${id}`).set(authed())).status).toBe(204);
  expect(existsSync(join(dir, fileName!))).toBe(false);
});
