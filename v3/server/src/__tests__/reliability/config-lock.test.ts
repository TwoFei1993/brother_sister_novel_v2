// R3：全局变量回写 config.json 必须在 withWorkLock('config') 锁内重读合并，
// 否则并发回写（多本书同时生成）互相覆盖丢更新；与 PUT /api/config 同一把锁、同一个 key。
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { persistVariablesServer } from '../../services/novel-gen/finalize';
import { dataDir } from '../../routes/core/paths';
import { readJson, writeJsonAtomic } from '../../storage/store';
import { withWorkLock } from '../../middleware/writer';
import type { Work } from '@shared/work';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-config-lock-'));
  vi.stubEnv('DATA_DIR', root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const configFile = () => join(dataDir(), 'config.json');
const work = { id: 'w-lock', settings: {} } as unknown as Work;
const globalsOnly = (entries: Record<string, string>) => ({ work: new Map<string, string>(), global: new Map(Object.entries(entries)) });

async function seedConfig(): Promise<void> {
  await writeJsonAtomic(configFile(), { model: 'keep-me', globalVariables: { base: '1' } });
}

it('12 路并发回写各不相同的全局变量，一个都不丢', async () => {
  await seedConfig();
  await Promise.all(
    Array.from({ length: 12 }, (_, i) => persistVariablesServer(work, globalsOnly({ [`g${i}`]: String(i) }))),
  );
  const config = await readJson<{ model: string; globalVariables: Record<string, string> }>(configFile());
  expect(config?.model).toBe('keep-me');
  expect(Object.keys(config!.globalVariables).sort()).toEqual(['base', ...Array.from({ length: 12 }, (_, i) => `g${i}`)].sort());
});

it('回写与同 key 的 config 锁串行：锁内读到的都是对方的最新结果', async () => {
  await seedConfig();
  const order: string[] = [];
  const held = withWorkLock('config', async () => {
    order.push('held:start');
    await new Promise((r) => setTimeout(r, 30));
    order.push('held:end');
  });
  const write = persistVariablesServer(work, globalsOnly({ mine: 'x' })).then(() => order.push('wrote'));
  await Promise.all([held, write]);
  // 回写排在锁后面：先 held:start/held:end 再 wrote
  expect(order).toEqual(['held:start', 'held:end', 'wrote']);
});

it('没有全局变量时不碰 config.json（mtime 不变）', async () => {
  await seedConfig();
  const before = await readJson(configFile());
  await persistVariablesServer(work, { work: new Map([['w', '1']]), global: new Map() });
  expect(await readJson(configFile())).toEqual(before);
});
