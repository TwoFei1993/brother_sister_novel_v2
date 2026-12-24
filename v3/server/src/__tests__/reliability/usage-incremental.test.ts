// R14：usageSummary 按字节偏移增量读 studio-usage.jsonl（文件只增不减，全量读会随调用量线性变慢）。
// 通过包装 fs.open 返回的句柄记录每次读取的起始位置，证明第二次只读新增的字节。
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { recordUsage, usageSummary } from '../../services/usage';
import type { Usage } from '@shared/hooks/usage';

const io = vi.hoisted(() => ({ positions: [] as number[] }));
vi.mock('node:fs/promises', async (load) => {
  const fs = await load<typeof import('node:fs/promises')>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const handle = await fs.open(...args);
      const read = handle.read.bind(handle);
      handle.read = ((buffer: NodeJS.ArrayBufferView, offset: number, length: number, position: number) => {
        io.positions.push(position);
        return read(buffer, offset, length, position);
      }) as unknown as typeof handle.read;
      return handle;
    },
  };
});

let root: string;
const file = () => join(root, 'studio-usage.jsonl');
const row = (model: string, quantity: number): Usage => ({ unit: 'input', model, quantity });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-usage-'));
  vi.stubEnv('DATA_DIR', root);
  io.positions = [];
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const sum = async (model: string) => (await usageSummary()).find((r) => r.model === model)?.quantity;

it('第二次汇总只读新增的字节，结果与全量解析一致', async () => {
  await recordUsage(row('a', 1), row('b', 2));
  expect(await usageSummary()).toEqual([row('a', 1), row('b', 2)]);
  const firstSize = (await readFile(file())).length;
  expect(io.positions).toEqual([0]);

  io.positions = [];
  await recordUsage(row('a', 3));
  expect(await sum('a')).toBe(4);
  expect(await sum('b')).toBe(2);
  // 新一次读取从上次读到的字节处开始，而不是 0
  expect(io.positions).toEqual([firstSize]);
});

it('文件没有新增时不读盘，直接返回缓存', async () => {
  await recordUsage(row('a', 1));
  await usageSummary();
  io.positions = [];
  expect(await usageSummary()).toEqual([row('a', 1)]);
  expect(io.positions).toEqual([]);
});

it('文件被截短 / 重写后从头重读，不沿用旧缓存', async () => {
  await recordUsage(row('old', 100));
  expect(await sum('old')).toBe(100);
  await writeFile(file(), JSON.stringify({ time: 1, rows: [row('new', 5)] }) + '\n');
  expect(await usageSummary()).toEqual([row('new', 5)]);
});

it('文件不存在返回空；损坏的行跳过并告警', async () => {
  expect(await usageSummary()).toEqual([]);
  await appendFile(file(), '{坏行\n' + JSON.stringify({ time: 1, rows: [row('ok', 1)] }) + '\n', 'utf8');
  expect(await usageSummary()).toEqual([row('ok', 1)]);
});

it('末尾半行（写到一半）暂不消费，补齐后计入', async () => {
  const line = JSON.stringify({ time: 1, rows: [row('half', 7)] });
  await appendFile(file(), line.slice(0, 20), 'utf8');
  expect(await usageSummary()).toEqual([]);
  await appendFile(file(), line.slice(20) + '\n', 'utf8');
  expect(await usageSummary()).toEqual([row('half', 7)]);
});

it('并发汇总不重复累加：多个请求同时到达（多标签页 / 刷新时在途请求未取消）只读一次，结果一致', async () => {
  await recordUsage(row('a', 100));
  const results = await Promise.all([usageSummary(), usageSummary(), usageSummary()]);

  expect(results).toEqual([[row('a', 100)], [row('a', 100)], [row('a', 100)]]);
  expect(await sum('a')).toBe(100); // 修复前：后到的请求把同一段读了两遍，算成 200
  expect(io.positions).toEqual([0]); // 只读了一次
});
