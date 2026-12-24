// R10 / R11：删书时取消该书进行中的生成任务；取消检查器顺带看作品目录是否还在；回收站的彻底删除与自动过期。
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { HttpError } from '../../middleware/validate';
import { signToken } from '../../middleware/auth';
import { makeCancelChecker, llmTasksDir } from '../../routes/llm/tasksNovel';
import { activeIndex, archiveTick } from '../../routes/llm/taskIndex';
import { purgeExpiredSnapshots, trashRoot } from '../../routes/works/trash';
import { worksRouter } from '../../routes/works';
import { worksDir } from '../../routes/works/works';
import { readJson, writeJsonAtomic } from '../../storage/store';
import type { TaskFile } from '../../routes/llm/tasks';
import type { Work } from '@shared/work';

const authed = () => ({ Cookie: `token=${signToken()}` });
let root: string;

function testApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api', worksRouter);
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err instanceof HttpError ? err.status : 500).json({ error: err instanceof Error ? err.message : String(err) });
  });
  return app;
}

async function createNovel(app: Express): Promise<string> {
  const res = await request(app).post('/api/works').set(authed()).send({ title: '正在生成的书', mode: 'novel', genre: 'g' });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

async function seedRunningTask(workId: string): Promise<string> {
  const id = '11111111-2222-4333-8444-555555555555';
  const task: TaskFile = { id, status: 'running', createdAt: Date.now(), kind: 'novel-chapter', workId };
  await writeJsonAtomic(join(llmTasksDir(), `${id}.json`), task);
  return id;
}

/** 回收站里造一个快照目录（与 deleteWork 的布局一致：<13 位毫秒>-<uuid>） */
async function seedSnapshot(workId: string, title: string, ageMs = 0): Promise<string> {
  const snapshot = `${Date.now() - ageMs}-${'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'}`;
  const dir = join(trashRoot(), workId, snapshot);
  await mkdir(dir, { recursive: true });
  const work: Work = {
    id: workId, revision: 1, title, mode: 'novel', genre: 'g', characterIds: [], worldbookIds: [], factionIds: [], itemIds: [],
    presetId: '', regexScriptIds: [], settings: {} as Work['settings'], voiceMap: {}, stats: { messageCount: 0, chapterCount: 0, charCount: 0 },
    createdAt: 1, updatedAt: 1,
  };
  await writeJsonAtomic(join(dir, 'work.json'), work);
  await writeFile(join(dir, 'messages.jsonl'), '正文');
  return snapshot;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-work-lifecycle-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

// ---------- R10 ----------

it('删书把该书 running 的生成任务标成 cancelRequested（走任务写队列，不改其他字段）', async () => {
  const app = testApp();
  const workId = await createNovel(app);
  const taskId = await seedRunningTask(workId);
  await activeIndex(); // 让活动索引先认领这个任务（生产里由提交接口认领）
  const res = await request(app).delete(`/api/works/${workId}`).set(authed());
  expect(res.status).toBe(200);
  const task = await readJson<TaskFile>(join(llmTasksDir(), `${taskId}.json`));
  expect(task).toMatchObject({ status: 'running', workId, cancelRequested: true });
  expect(existsSync(join(worksDir(), workId))).toBe(false);
});

it('已结束的任务不受删书影响；没有任务的书照常可删', async () => {
  const app = testApp();
  const workId = await createNovel(app);
  const taskId = await seedRunningTask(workId);
  await writeJsonAtomic(join(llmTasksDir(), `${taskId}.json`), { id: taskId, status: 'done', createdAt: 1, kind: 'novel-chapter', workId });
  await activeIndex();
  expect((await request(app).delete(`/api/works/${workId}`).set(authed())).status).toBe(200);
  expect((await readJson<TaskFile>(join(llmTasksDir(), `${taskId}.json`)))?.cancelRequested).toBeUndefined();
  const other = await createNovel(app);
  expect((await request(app).delete(`/api/works/${other}`).set(authed())).status).toBe(200);
});

it('取消检查器：作品目录被删后立刻视同取消（不等 5 秒节流），目录还在时按任务文件判定', async () => {
  const workId = 'book-gone';
  await mkdir(join(worksDir(), workId), { recursive: true });
  const checker = makeCancelChecker('11111111-2222-4333-8444-555555555555', workId, Date.now() + 60_000);
  expect(checker()).toBe(false);
  await rm(join(worksDir(), workId), { recursive: true, force: true });
  expect(checker()).toBe(true);
});

// ---------- R11 ----------

it('DELETE /api/trash/:id/:snapshot 彻底删除快照目录，返回 {ok:true}', async () => {
  const app = testApp();
  const workId = 'purge-me';
  const snapshot = await seedSnapshot(workId, '待彻底删除');
  expect(existsSync(join(trashRoot(), workId, snapshot))).toBe(true);
  const res = await request(app).delete(`/api/trash/${workId}/${snapshot}`).set(authed());
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true });
  expect(existsSync(join(trashRoot(), workId, snapshot))).toBe(false);
});

it('回收站里有一个快照损坏：列表照常返回、其余快照可恢复；损坏的标出来且可以彻底删除', async () => {
  const app = testApp();
  const good = await seedSnapshot('book-good', '好快照');
  const bad = await seedSnapshot('book-bad', '坏快照');
  await writeFile(join(trashRoot(), 'book-bad', bad, 'work.json'), '{ 不是 JSON');

  const list = await request(app).get('/api/trash').set(authed());
  expect(list.status).toBe(200); // 修复前：一个坏快照让整个列表 500
  const rows = list.body as Array<{ id: string; snapshot: string; title: string; corrupt?: boolean }>;
  expect(rows.find((r) => r.id === 'book-good')).toMatchObject({ snapshot: good, title: '好快照' });
  expect(rows.find((r) => r.id === 'book-good')?.corrupt).toBeFalsy();
  expect(rows.find((r) => r.id === 'book-bad')).toMatchObject({ snapshot: bad, corrupt: true });

  expect((await request(app).post(`/api/trash/book-good/${good}`).set(authed())).status).toBe(200);
  // 坏快照恢复：给出明确原因；可以彻底删除（修复前：拿不到快照名，也就删不掉）
  const restore = await request(app).post(`/api/trash/book-bad/${bad}`).set(authed());
  expect(restore.status).toBe(422);
  expect(String(restore.body.error)).toContain('损坏');
  expect((await request(app).delete(`/api/trash/book-bad/${bad}`).set(authed())).status).toBe(200);
});

it('彻底删除：快照不存在 404，格式非法 400，读者 403，未登录 401', async () => {
  const app = testApp();
  const workId = 'purge-404';
  await seedSnapshot(workId, 'x');
  expect((await request(app).delete(`/api/trash/${workId}/1700000000000-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee`).set(authed())).status).toBe(404);
  expect((await request(app).delete(`/api/trash/${workId}/not-a-snapshot`).set(authed())).status).toBe(400);
  expect((await request(app).delete(`/api/trash/${workId}/..%2F..%2Fetc`).set(authed())).status).toBe(400);
  // 作品 id 非法按「不存在」处理（与 restoreWork 同语义），不会拼出 trash 根之外的路径
  expect((await request(app).delete('/api/trash/..%2Foutside/1700000000000-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee').set(authed())).status).toBe(404);
  const reader = `token=${signToken({ uid: 'u1', role: 'reader' })}`;
  const snapshot = await seedSnapshot(workId, 'y');
  expect((await request(app).delete(`/api/trash/${workId}/${snapshot}`).set('Cookie', reader)).status).toBe(403);
  expect(existsSync(join(trashRoot(), workId, snapshot))).toBe(true);
  expect((await request(app).delete(`/api/trash/${workId}/${snapshot}`)).status).toBe(401);
});

it('彻底删除拒绝符号链接 / 目录之外的路径，不碰真实目标', async () => {
  const app = testApp();
  const workId = 'purge-link';
  const outside = join(root, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'keep.txt'), '别删我');
  const snapshot = `${Date.now()}-bbbbbbbb-cccc-4ddd-8eee-ffffffffffff`;
  await mkdir(join(trashRoot(), workId), { recursive: true });
  await symlink(outside, join(trashRoot(), workId, snapshot), 'junction');
  const res = await request(app).delete(`/api/trash/${workId}/${snapshot}`).set(authed());
  expect(res.status).toBe(404);
  expect(existsSync(join(outside, 'keep.txt'))).toBe(true);
});

it('TRASH_RETENTION_DAYS 未设置 / 非法时，每日归档 tick 不清任何快照', async () => {
  const old = await seedSnapshot('keep-1', '老书', 400 * 86_400_000);
  delete process.env.TRASH_RETENTION_DAYS;
  await archiveTick();
  expect(existsSync(join(trashRoot(), 'keep-1', old))).toBe(true);
  vi.stubEnv('TRASH_RETENTION_DAYS', 'abc');
  await archiveTick();
  expect(existsSync(join(trashRoot(), 'keep-1', old))).toBe(true);
  vi.stubEnv('TRASH_RETENTION_DAYS', '0');
  await archiveTick();
  expect(existsSync(join(trashRoot(), 'keep-1', old))).toBe(true);
});

it('TRASH_RETENTION_DAYS=30：每日 tick 清掉超过 30 天的快照，30 天内的保留', async () => {
  vi.stubEnv('TRASH_RETENTION_DAYS', '30');
  const old = await seedSnapshot('old-book', '老书', 31 * 86_400_000);
  const fresh = await seedSnapshot('fresh-book', '新书', 29 * 86_400_000);
  await archiveTick();
  expect(existsSync(join(trashRoot(), 'old-book', old))).toBe(false);
  expect(existsSync(join(trashRoot(), 'fresh-book', fresh))).toBe(true);
  expect((await stat(join(trashRoot(), 'old-book'))).isDirectory()).toBe(true); // 作品层目录保留
});

it('purgeExpiredSnapshots 只动合法命名的快照目录，跳过符号链接', async () => {
  const outside = join(root, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'keep.txt'), '别删我');
  const old = await seedSnapshot('old-book', '老书', 40 * 86_400_000);
  await seedSnapshot('old-book', '更新的快照', 5 * 86_400_000);
  await mkdir(join(trashRoot(), 'old-book', '不是快照的目录'), { recursive: true });
  await symlink(outside, join(trashRoot(), 'old-book', `${Date.now() - 40 * 86_400_000}-cccccccc-dddd-4eee-8fff-000000000000`), 'junction');
  const purged = await purgeExpiredSnapshots(30);
  expect(purged).toEqual([join(trashRoot(), 'old-book', old)]);
  expect(existsSync(join(outside, 'keep.txt'))).toBe(true);
  expect(existsSync(join(trashRoot(), 'old-book', '不是快照的目录'))).toBe(true);
});
