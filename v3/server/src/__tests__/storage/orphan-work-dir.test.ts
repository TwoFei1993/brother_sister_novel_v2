// 转短剧分两步落盘（先 duanju/project.json，再 work.json）：第二步失败时不能留下孤儿目录——
// 那个目录在书架上看不到、没有出口，里面的 project.json 含全文剧本，没人清理、随备份膨胀。
import { readdir } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import request from 'supertest';

import { createApp } from '../../app';
import { signToken } from '../../middleware/auth';
import { worksDir } from '../../routes/works/works';
import { chapterMsg, mkWork, seedMessages, seedWork, WID } from '../novel-fixture';

const io = vi.hoisted(() => ({ failWorkFile: false }));
vi.mock('../../storage/store', async (load) => {
  const fs = await load<typeof import('../../storage/store')>();
  return {
    ...fs,
    writeJsonAtomic: async <T>(file: string, data: T) => {
      if (io.failWorkFile && file.endsWith('work.json')) throw new Error('磁盘已满（模拟）');
      return fs.writeJsonAtomic(file, data);
    },
  };
});

it('work.json 写不下去：不留孤儿目录', async () => {
  const app = createApp();
  await seedWork(mkWork());
  await seedMessages([chapterMsg('m1', 1, '甲'.repeat(60000))]);
  const before = (await readdir(worksDir())).sort();

  io.failWorkFile = true;
  const res = await request(app).post('/api/works/' + WID + '/convert-to-duanju').set('Cookie', 'token=' + signToken()).send({ first: 1, last: 1, inherit: true });
  io.failWorkFile = false;

  expect(res.status).toBe(500);
  // 修复前：多出一个没有 work.json 的目录
  expect((await readdir(worksDir())).sort()).toEqual(before);
});
