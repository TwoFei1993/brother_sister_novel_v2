import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { llmTasksRouter, sweepInterruptedTasks, type TaskFile } from '../../../routes/llm/tasks';
import * as novel from '../../../routes/llm/tasksNovel';
import { llmTasksDir } from '../../../routes/llm/tasksNovel';
import * as store from '../../../storage/store';
import { acquireNovelSlot, releaseNovelSlot, setDesiredParallel } from '../../../services/novelQueue';

const app = express().use(express.json()).use('/tasks', llmTasksRouter);
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'queue-test-'));
  vi.stubEnv('DATA_DIR', root);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('同书同时提交只接收一次，失败后可重试', async () => {
  setDesiredParallel(1);
  await acquireNovelSlot();
  const submit = () => request(app).post('/tasks').send({
    kind: 'novel-chapter', workId: 'missing', prefs: { source: 'openai', model: 'test' },
  });
  const responses = await Promise.all([submit(), submit(), submit()]);
  releaseNovelSlot();
  await vi.waitFor(async () => expect((await request(app).get('/tasks/active')).body.tasks).toEqual([]));
  expect(responses.map(r => r.status).sort()).toEqual([202, 409, 409]);
  const retry = await submit();
  expect(retry.status).toBe(202);
  await vi.waitFor(async () => expect((await request(app).get('/tasks/' + retry.body.taskId)).body.status).toBe('failed'));
});

it('调低并发时收回多余槽位后才放行', async () => {
  setDesiredParallel(2);
  await acquireNovelSlot();
  await acquireNovelSlot();
  setDesiredParallel(1);
  let started = false;
  const queued = acquireNovelSlot().then(() => { started = true; });
  releaseNovelSlot();
  await Promise.resolve();
  const tooEarly = started;
  releaseNovelSlot();
  await queued;
  releaseNovelSlot();
  expect(tooEarly).toBe(false);
});

it('启动归档超过 30 天的终态，仍可读取且拒绝取消', async () => {
  const id = randomUUID();
  const file = join(llmTasksDir(), id + '.json');
  await store.writeJsonAtomic<TaskFile>(file, { id, status: 'done', text: '保留', createdAt: 1 });
  await utimes(file, 1, 1);
  await sweepInterruptedTasks();
  expect(await store.readJson<TaskFile>(file)).toBeNull();
  expect((await request(app).get('/tasks/' + id)).body.text).toBe('保留');
  expect((await request(app).post('/tasks/' + id + '/cancel')).body.ok).toBe(false);
});

it('启动后活动列表不再读历史任务', async () => {
  const id = randomUUID();
  await store.writeJsonAtomic<TaskFile>(join(llmTasksDir(), id + '.json'), { id, status: 'failed', createdAt: Date.now() });
  await sweepInterruptedTasks();
  const spy = vi.spyOn(store, 'readJson');
  await request(app).get('/tasks/active').expect(200);
  expect(spy).not.toHaveBeenCalled();
});

it('取消排在终态写之后，不会回滚结果', async () => {
  const id = randomUUID();
  const file = join(llmTasksDir(), id + '.json');
  const task: TaskFile = { id, status: 'running', createdAt: Date.now() };
  await store.writeJsonAtomic(file, task);
  const enqueue = novel.enqueueTaskWrite;
  vi.spyOn(novel, 'enqueueTaskWrite').mockImplementationOnce((key, fn) => {
    void enqueue(key, () => store.writeJsonAtomic(file, { ...task, status: 'done' }));
    return enqueue(key, fn);
  });
  const result = await request(app).post('/tasks/' + id + '/cancel');
  expect(result.body.ok).toBe(false);
  expect((await store.readJson<TaskFile>(file))?.status).toBe('done');
});

it('重启时无法写入失败状态也不会一直轮询，下一次启动可恢复落盘', async () => {
  const id = randomUUID();
  const file = join(llmTasksDir(), id + '.json');
  await store.writeJsonAtomic<TaskFile>(file, { id, status: 'pending', createdAt: Date.now() });
  vi.spyOn(store, 'writeJsonAtomicRetry').mockRejectedValueOnce(new Error('ENOSPC'));
  expect(await sweepInterruptedTasks()).toBe(0);
  expect((await request(app).get('/tasks/' + id)).body.status).toBe('failed');
  expect(await sweepInterruptedTasks()).toBe(1);
  expect((await store.readJson<TaskFile>(file))?.status).toBe('failed');
});
