// 历史任务归档的容错：文件系统不支持硬链接时回退为「复制后删除原文件」，归档内容完整可读；
// 目标已存在且不是同一文件时保留原文件、不覆盖历史。
// （从 startup-sweep.test.ts 拆出：清扫属于第一批安全修复，归档的回退逻辑在 taskIndex.ts，随第二批提交。）
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { archiveTick } from '../../routes/llm/taskIndex';
import { llmTasksDir } from '../../routes/llm/tasksNovel';
import type { TaskFile } from '../../routes/llm/tasks';
import { readJson, writeJsonAtomic } from '../../storage/store';

const linkMode = vi.hoisted(() => ({ code: '' as '' | 'ENOTSUP' | 'EEXIST' }));
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return {
    ...fs,
    link: async (src: Parameters<typeof fs.link>[0], dst: Parameters<typeof fs.link>[1]) => {
      if (linkMode.code) throw Object.assign(new Error('模拟 link 失败'), { code: linkMode.code });
      return fs.link(src, dst);
    },
  };
});

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-task-archive-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
  linkMode.code = '';
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('文件系统不支持硬链接时复制后删除原文件，归档内容完整可读', async () => {
  linkMode.code = 'ENOTSUP';
  const id = '11111111-2222-4333-8444-555555555555';
  const file = join(llmTasksDir(), `${id}.json`);
  await writeJsonAtomic<TaskFile>(file, { id, status: 'done', text: '保留的正文', createdAt: 1 });
  await utimes(file, 1, 1);
  await archiveTick();
  expect(existsSync(file)).toBe(false);
  const archived = join(llmTasksDir(), 'archive', id.slice(0, 2), `${id}.json`);
  expect(await readJson<TaskFile>(archived)).toMatchObject({ id, status: 'done', text: '保留的正文' });
  expect(await readdir(llmTasksDir())).toEqual(['archive']);
});

it('目标已存在且不是同一文件时保留原文件、不覆盖历史', async () => {
  linkMode.code = 'EEXIST';
  const id = '66666666-2222-4333-8444-555555555555';
  const file = join(llmTasksDir(), `${id}.json`);
  await writeJsonAtomic<TaskFile>(file, { id, status: 'done', text: '新', createdAt: 1 });
  await utimes(file, 1, 1);
  const archived = join(llmTasksDir(), 'archive', id.slice(0, 2), `${id}.json`);
  await mkdir(join(llmTasksDir(), 'archive', id.slice(0, 2)), { recursive: true });
  await writeJsonAtomic<TaskFile>(archived, { id, status: 'done', text: '旧历史', createdAt: 1 });
  await archiveTick();
  expect((await readJson<TaskFile>(file))?.text).toBe('新');
  expect((await readJson<TaskFile>(archived))?.text).toBe('旧历史');
});
