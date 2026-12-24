// R13：启动清扫崩溃残留的临时文件（*.tmp / .upload-* / tmpdir 下的 duanju-merge-*）。
// 文件类按 10 分钟判断，目录类按一天并看其下最新文件。
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sweepStaleTempFiles } from '../../storage/sweep';

let root: string;
let fakeTmp: string;
const OLD = 60 * 60 * 1000; // 一小时前

async function touch(path: string, ageMs: number, content = 'x'): Promise<void> {
  await writeFile(path, content);
  await age(path, ageMs);
}
/** 把 mtime/atime 拨到过去（目录也可以：崩溃残留目录的 mtime = 最后一次往里写文件的时间） */
async function age(path: string, ageMs: number): Promise<void> {
  const t = new Date(Date.now() - ageMs);
  await utimes(path, t, t);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-sweep-'));
  fakeTmp = await mkdtemp(join(tmpdir(), 'v3-sweep-tmp-'));
  vi.stubEnv('DATA_DIR', root);
  vi.stubEnv('ACCESS_PASSWORD', 'test123');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
  await rm(fakeTmp, { recursive: true, force: true });
});

// 目录类残留的阈值是一天（见 STALE_DIR_MS）：目录的 mtime 只在直接子项增删时才变，
// 一个合成了很久、期间没有新增顶层文件的在途工作目录，mtime 可能已经很旧。
const ANCIENT = OLD * 48; // 两天前

it('清扫：删掉超过 10 分钟的 *.tmp / .upload-*，新写入的与 .corrupt 副本不动', async () => {
  await mkdir(join(root, 'works', 'w1', 'duanju', 'images'), { recursive: true });
  await mkdir(join(root, 'llm-tasks'), { recursive: true });
  await touch(join(root, 'works', 'w1', 'work.json.tmp'), OLD);
  await touch(join(root, 'works', 'w1', 'duanju', 'images', '.upload-deadbeef.png'), OLD);
  await touch(join(root, 'llm-tasks', 'abc.json.tmp'), OLD);
  await touch(join(root, 'works', 'w1', 'messages.jsonl.corrupt-1700000000000'), OLD);
  await touch(join(root, 'works', 'w1', 'work.json'), OLD, '{}');
  await touch(join(root, 'works', 'w1', 'fresh.json.tmp'), 30_000); // 30 秒前：进行中的写
  // 名字像临时文件的目录：按目录的一天阈值算，一小时前的不动
  await mkdir(join(root, 'works', 'w1', 'work.json.tmp.dir'), { recursive: true });
  await touch(join(root, 'works', 'w1', 'work.json.tmp.dir', 'part'), OLD);
  await age(join(root, 'works', 'w1', 'work.json.tmp.dir'), OLD);

  const removed = await sweepStaleTempFiles({ dataDir: root, tmpDir: fakeTmp });
  const norm = (p: string) => p.replace(fakeTmp, '<tmp>').replace(root, '').split(sep).join('/');
  expect(removed.map(norm).sort()).toEqual([
    '/llm-tasks/abc.json.tmp',
    '/works/w1/duanju/images/.upload-deadbeef.png',
    '/works/w1/work.json.tmp',
  ].sort());
  for (const p of removed) expect(existsSync(p), p).toBe(false);
  expect(existsSync(join(root, 'works', 'w1', 'work.json'))).toBe(true);
  expect(existsSync(join(root, 'works', 'w1', 'fresh.json.tmp'))).toBe(true);
  expect(existsSync(join(root, 'works', 'w1', 'messages.jsonl.corrupt-1700000000000'))).toBe(true);
  expect(existsSync(join(root, 'works', 'w1', 'work.json.tmp.dir', 'part'))).toBe(true);
});

it('成片合成的工作目录（tmpdir 下的 duanju-merge-*）：两天没动过的才删，一小时前的与刚写的都留着', async () => {
  await mkdir(join(fakeTmp, 'duanju-merge-ancient'), { recursive: true });
  await touch(join(fakeTmp, 'duanju-merge-ancient', 'subs.srt'), ANCIENT);
  await age(join(fakeTmp, 'duanju-merge-ancient'), ANCIENT);
  // 目录自身很旧、但里面的字幕一小时前刚写过：还在用（长合成期间目录 mtime 不更新）
  await mkdir(join(fakeTmp, 'duanju-merge-long-running'), { recursive: true });
  await touch(join(fakeTmp, 'duanju-merge-long-running', 'subs.srt'), OLD);
  await age(join(fakeTmp, 'duanju-merge-long-running'), ANCIENT);
  await mkdir(join(fakeTmp, 'duanju-merge-fresh'), { recursive: true });
  await touch(join(fakeTmp, 'duanju-merge-fresh', 'subs.srt'), 30_000);
  await touch(join(fakeTmp, 'unrelated.txt'), ANCIENT);

  const removed = await sweepStaleTempFiles({ dataDir: root, tmpDir: fakeTmp });
  expect(removed.map((p) => p.replace(fakeTmp, '<tmp>').split(sep).join('/'))).toEqual(['<tmp>/duanju-merge-ancient']);
  expect(existsSync(join(fakeTmp, 'duanju-merge-long-running', 'subs.srt'))).toBe(true);
  expect(existsSync(join(fakeTmp, 'duanju-merge-fresh', 'subs.srt'))).toBe(true);
  expect(existsSync(join(fakeTmp, 'unrelated.txt'))).toBe(true);
});

it('清扫：数据目录不存在时静默返回空', async () => {
  expect(await sweepStaleTempFiles({ dataDir: join(root, 'nope'), tmpDir: join(fakeTmp, 'nope') })).toEqual([]);
});
// 任务归档的容错用例在 __tests__/storage/task-archive.test.ts
