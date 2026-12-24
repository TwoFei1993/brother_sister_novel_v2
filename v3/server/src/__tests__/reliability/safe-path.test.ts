// R7：project 内自由字符串 path（StoredImage.path / finalVideo.path）的读取点校验——
// resolve 后必须仍落在该作品的 duanju/ 目录内且扩展名在白名单内，否则 400；qc 的文件名白名单。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { HttpError } from '../../middleware/validate';
import { exportDuanjuEpisode } from '../../routes/duanju/export';
import { generateDuanjuImage } from '../../routes/duanju/images';
import { mountDuanjuQc } from '../../routes/duanju/qc';
import { duanjuMediaPath, MEDIA_FILE_RE } from '../../routes/duanju/media/safe-path';
import * as image from '../../services/image';
import { wrap } from '../../routes/works/works';

let root: string;
const WORK = 'w1';
const SECRET = '顶层机密，不该被读走';

function testApp(): Express {
  const app = express();
  app.use(express.json());
  app.get('/works/:id/duanju/export/:episodeId', wrap(exportDuanjuEpisode));
  app.post('/works/:id/duanju/images', wrap(generateDuanjuImage));
  mountDuanjuQc(app);
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err instanceof HttpError ? err.status : 500).json({ error: err instanceof Error ? err.message : String(err) });
  });
  return app;
}

async function seedProject(paths: { grid?: string; sheet?: string }): Promise<void> {
  const du = join(root, 'works', WORK, 'duanju');
  await mkdir(join(du, 'images'), { recursive: true });
  await writeFile(join(du, 'images', 'ok.png'), Buffer.from('89504e470d0a1a0a', 'utf8'));
  await writeFile(join(root, 'secrets.json'), SECRET);
  const project = {
    revision: 1, style: '写实', script: { source: 'manual', text: '', confirmed: false, updatedAt: 1 },
    reviewCards: { summary: '', eventChain: [], conflict: '', characterRelations: '', emotionPoints: [], visualActions: [], riskReplacements: [], confirmed: {} },
    targetEpisodes: 1, protagonists: '', createdAt: 1, updatedAt: 1,
    characters: [{ id: 'c1', name: '甲', profile: '', sheetImages: [{ id: 'img1', path: paths.sheet ?? 'duanju/images/ok.png', prompt: '', createdAt: 1 }], refImageId: 'img1', updatedAt: 1 }],
    scenes: [], props: [], episodes: [{ id: 'ep1', index: 1, title: '第一集', synopsis: '' }],
    shots: [{ id: 's1', episodeId: 'ep1', index: 1, shotSize: '中景', cameraMove: '固定', actionStart: '', actionEnd: '', staging: '', dialog: '', gridPrompt: '',
      gridImage: { id: 'g1', path: paths.grid ?? 'duanju/images/ok.png', prompt: '', createdAt: 1 }, characterIds: [], propIds: [], frames: [], updatedAt: 1 }],
  };
  await writeFile(join(du, 'project.json'), JSON.stringify(project), 'utf-8');
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-safe-path-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"score":90,"verdict":"通过","issues":[]}' } }] }) })));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('duanjuMediaPath：目录内的白名单路径放行，越界 / 绝对路径 / 非白名单扩展名一律 400', () => {
  const base = resolve(root, 'works', WORK, 'duanju');
  expect(duanjuMediaPath(WORK, 'duanju/images/ok.png')).toBe(join(base, 'duanju', 'images', 'ok.png'));
  // 老作品手工放入的中文文件名也放行（只看是否在目录内 + 扩展名）
  expect(duanjuMediaPath(WORK, 'duanju/images/陆惊尘-特写.png')).toContain('陆惊尘-特写.png');
  for (const bad of ['../../../secrets.json', 'duanju/../../secrets.json', join(root, 'secrets.json'), 'duanju/project.json', 'duanju/images/x.txt', 'duanju/images/../project.json']) {
    let caught: unknown;
    try { duanjuMediaPath(WORK, bad); } catch (err) { caught = err; }
    expect(caught, bad).toBeInstanceOf(HttpError);
    expect((caught as HttpError).status, bad).toBe(400);
  }
});

it('MEDIA_FILE_RE 与 /files/:name 的文件名白名单一致', () => {
  expect(MEDIA_FILE_RE.test('abc-123.png')).toBe(true);
  expect(MEDIA_FILE_RE.test('v.mp4')).toBe(true);
  expect(MEDIA_FILE_RE.test('..\\..\\secrets.json')).toBe(false);
  expect(MEDIA_FILE_RE.test('a.png\\x')).toBe(false);
  expect(MEDIA_FILE_RE.test('x.txt')).toBe(false);
});

it('整集导出：gridImage.path 指向作品目录之外 → 400，不会把外部文件打进 zip', async () => {
  await seedProject({ grid: '../../../secrets.json' });
  const res = await request(testApp()).get(`/works/${WORK}/duanju/export/ep1`);
  expect(res.status).toBe(400);
  expect(res.text).not.toContain(SECRET);
});

it('整集导出：合法路径照常打包（回归）', async () => {
  await seedProject({});
  const res = await request(testApp()).get(`/works/${WORK}/duanju/export/ep1`);
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toBe('application/zip');
});

it('生图参考图：sheetImage.path 越界 → 400，不把作品目录外的文件送给上游', async () => {
  await seedProject({ sheet: '../../../secrets.json' });
  const spy = vi.spyOn(image, 'callImageGeneration');
  const res = await request(testApp()).post(`/works/${WORK}/duanju/images`).send({ kind: 'character', refId: 'c1', prompt: '一张图' });
  expect(res.status).toBe(400);
  expect(spy).not.toHaveBeenCalled();
});

it('qc-frame：反斜杠穿越的 refPath → 400，不调上游', async () => {
  await seedProject({});
  // qc 自己读 secrets.json 取智谱 key：这里只写测试目录内的临时文件
  await writeFile(join(root, 'secrets.json'), JSON.stringify({ zhipu: { apiKey: 'k' } }));
  await mkdir(join(root, 'qc-secret'), { recursive: true });
  await writeFile(join(root, 'qc-secret', 's.png'), Buffer.from('89504e470d0a1a0a', 'utf8'));
  // 修复前 Windows 上 split('/').pop() 得到 '..\..\..\qc-secret\s.png'，join 后落到 root/qc-secret/s.png
  const res = await request(testApp())
    .post(`/works/${WORK}/duanju/qc-frame`)
    .send({ refPath: 'duanju/images/..\\..\\..\\qc-secret\\s.png', framePath: 'duanju/images/ok.png' });
  expect(res.status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});
