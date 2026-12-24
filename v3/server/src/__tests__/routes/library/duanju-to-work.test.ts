// R6：短剧资产「导入作品」全程持 work 锁、锁内重读、写回 revision+1——
// 与另一标签页的剧本编辑（PATCH /works/:id/duanju）并发时不丢更新，且对方的下一次 PATCH 会 409。
// node:fs/promises.copyFile 经 vi.mock 加闸：把导入停在「已持锁读完 project.json、正在复制图片」的窗口里。
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { HttpError } from '../../../middleware/validate';
import { signToken } from '../../../middleware/auth';
import { newDuanjuProject } from '@shared/duanju';
import { duanjuAssetsRouter } from '../../../routes/library/duanjuAssets';
import { wrap } from '../../../routes/works/works';
import { patchDuanjuProject } from '../../../routes/duanju/project';

const state = vi.hoisted(() => ({ gate: null as Promise<void> | null, entered: null as (() => void) | null }));
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return {
    ...fs,
    copyFile: async (src: Parameters<typeof fs.copyFile>[0], dst: Parameters<typeof fs.copyFile>[1], rest?: Parameters<typeof fs.copyFile>[2]) => {
      state.entered?.(); // 通知测试：复制已经开始（导入已持锁并读完 project.json）
      state.entered = null;
      if (state.gate) await state.gate;
      return fs.copyFile(src, dst, rest);
    },
  };
});

const authed = () => ({ Cookie: `token=${signToken()}` });
let root: string;
const TARGET = 'w2';
const PNG = Buffer.from('89504e470d0a1a0a', 'utf8');

function testApp(): Express {
  const app = express();
  app.use(express.json());
  app.patch('/works/:id/duanju', wrap(patchDuanjuProject));
  app.use('/api', duanjuAssetsRouter);
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err instanceof HttpError ? err.status : 500).json({ error: err instanceof Error ? err.message : String(err) });
  });
  return app;
}

async function seedTarget(): Promise<void> {
  const du = join(root, 'works', TARGET, 'duanju');
  await mkdir(du, { recursive: true });
  await writeFile(join(du, 'project.json'), JSON.stringify(newDuanjuProject({ targetEpisodes: 1, style: '', protagonists: '' }, 1)), 'utf-8');
}

/** 源作品 w1：一个角色 + 一张特写图，风格「水墨」 */
async function seedSource(): Promise<void> {
  const du = join(root, 'works', 'w1', 'duanju');
  await mkdir(join(du, 'images'), { recursive: true });
  await writeFile(join(du, 'images', '陆惊尘-特写.png'), PNG);
  await writeFile(join(du, 'project.json'), JSON.stringify({
    ...newDuanjuProject({ targetEpisodes: 1, style: '水墨', protagonists: '' }, 1), title: '仙侠测试剧',
    characters: [{ id: 'c1', name: '陆惊尘', profile: '少年剑修', sheetImages: [], refImageId: null, createdAt: 1, updatedAt: 1 }],
  }), 'utf-8');
}

/** 源作品导入为角色资产，返回资产 id */
async function seedAsset(app: Express): Promise<string> {
  await seedSource();
  await request(app).post('/api/import-from/w1').set(authed()).send({ type: 'characters' }).expect(200);
  const dir = join(root, 'duanju-assets', 'characters');
  return (await readdir(dir))[0]!.replace('.json', '');
}

const readProject = async () => JSON.parse(await readFile(join(root, 'works', TARGET, 'duanju', 'project.json'), 'utf8')) as {
  revision: number; protagonists: string; characters: unknown[]; style: string;
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-to-work-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
  state.gate = null;
  state.entered = null;
  await seedTarget();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('导入期间的 PATCH 不被旧快照覆盖：旧 revision 被 409 挡住，刷新重试后角色与编辑都在', async () => {
  const app = testApp();
  const assetId = await seedAsset(app);
  let release!: () => void;
  state.gate = new Promise<void>((r) => { release = r; });
  const copying = new Promise<void>((r) => { state.entered = r; });
  // supertest 的请求被 then/await 时才真正发出：转成真 Promise 立刻启动
  const importRun = request(app).post(`/api/characters/${assetId}/to-work/${TARGET}`).set(authed()).send().then((r) => r);
  // 等导入走到复制图片那一步（已持锁、已读 project.json），这时另一标签页保存剧本编辑
  await copying;
  const patch = () => request(app).patch(`/works/${TARGET}/duanju`).set(authed());
  const first = patch().send({ revision: 1, protagonists: '用户同时写的主角设定' }).then((r) => r);
  release();
  state.gate = null;
  const [imp, pat] = await Promise.all([importRun, first]);
  expect(imp.status).toBe(200);
  // 导入先持锁写回并 bump revision：拿旧 revision 的 PATCH 被 409 挡住，而不是被导入的旧快照悄悄覆盖
  expect(pat.status).toBe(409);

  const retry = await patch().send({ revision: 2, protagonists: '用户同时写的主角设定' });
  expect(retry.status).toBe(200);
  const project = await readProject();
  expect(project.characters).toHaveLength(1);
  expect(project.protagonists).toBe('用户同时写的主角设定');
  expect(project.revision).toBe(3);
});

it('风格导入同样持锁并 bump revision', async () => {
  const app = testApp();
  await seedSource();
  await request(app).post('/api/import-from/w1').set(authed()).send({ type: 'styles' }).expect(200);
  const dir = join(root, 'duanju-assets', 'styles');
  const assetId = (await readdir(dir))[0]!.replace('.json', '');
  const res = await request(app).post(`/api/styles/${assetId}/to-work/${TARGET}`).set(authed());
  expect(res.status).toBe(200);
  const project = await readProject();
  expect(project.style).toBe('水墨');
  expect(project.revision).toBe(2);
});

it('资产不存在仍 404', async () => {
  const app = testApp();
  const res = await request(app).post(`/api/styles/nope/to-work/${TARGET}`).set(authed()).send();
  expect(res.status).toBe(404);
});
