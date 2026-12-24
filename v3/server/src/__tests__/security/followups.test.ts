/**
 * 安全加固收尾：
 * - PUT /config 提交空串清除 ttsBaseUrl（合并语义下「键没出现」表示保留原值，清空必须显式传空串；
 *   否则设置页把地址清空后保存会显示成功、地址却没变）
 * - 作者账号对齐后 users.jsonl 被清掉，下一次登录重新种子（「已对齐」缓存不能跳过）
 * - 角色卡头像：旧数据登记的多一层目录的地址也能取到
 * 依赖在途改动的两项（读者读未上架作品的消息流 404、滚动摘要不被设置面板覆盖）在 with-inflight.test.ts。
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../../app';
import { AUTHOR_PASSWORD, loginAuthor, setupDataDir } from './helpers';

let dir = '';
let cleanup: () => Promise<void> = async () => undefined;
let app: Express;

beforeAll(async () => {
  const ctx = await setupDataDir('v3-security-followups-');
  dir = ctx.dir;
  cleanup = ctx.cleanup;
});

afterAll(async () => {
  await cleanup();
});

const configOf = async (): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));

describe('PUT /config 清空 TTS 地址', () => {
  it('提交空串 → 键被删除，globalVariables 保留', async () => {
    app = createApp();
    const cookie = await loginAuthor(app);
    await request(app)
      .put('/api/config')
      .set('Cookie', cookie)
      .send({ ttsBaseUrl: 'http://127.0.0.1:59997', globalVariables: { keep: 1 } })
      .expect(200);

    const res = await request(app).put('/api/config').set('Cookie', cookie).send({ ttsBaseUrl: '' }).expect(200);
    expect(res.body).toEqual({ ok: true });

    expect(await configOf()).toEqual({ globalVariables: { keep: 1 } });
    const got = await request(app).get('/api/config').set('Cookie', cookie).expect(200);
    expect(got.body).toEqual({ globalVariables: { keep: 1 } });
  });

  it('磁盘上本来就没有地址时提交空串 → 正常，不报错', async () => {
    app = createApp();
    const cookie = await loginAuthor(app);
    await request(app).put('/api/config').set('Cookie', cookie).send({ globalVariables: {} }).expect(200);
    await request(app).put('/api/config').set('Cookie', cookie).send({ ttsBaseUrl: '' }).expect(200);
    expect(await configOf()).toEqual({ globalVariables: {} });
  });

  it('非法地址仍被拒绝（空串之外的非法值 → 400）', async () => {
    app = createApp();
    const cookie = await loginAuthor(app);
    await request(app).put('/api/config').set('Cookie', cookie).send({ ttsBaseUrl: 'not-a-url' }).expect(400);
  });
});

describe('作者账号被清掉后重新种子', () => {
  it('对齐过一次后删除 users.jsonl，再登录仍是 200 且账号文件重新出现', async () => {
    app = createApp();
    await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD }).expect(200);
    const usersFile = join(dir, 'users.jsonl');
    expect(await readFile(usersFile, 'utf8')).toContain('"author"');

    await rm(usersFile);
    const again = await request(app).post('/api/auth/login').send({ password: AUTHOR_PASSWORD });
    expect(again.status).toBe(200);
    expect(await readFile(usersFile, 'utf8')).toContain('"author"');
  });
});

describe('角色卡头像地址', () => {
  it('旧数据登记的多一层目录的地址也能取到头像；新写法照常', async () => {
    app = createApp();
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(join(dir, 'characters'), { recursive: true });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'base64');
    await writeFile(join(dir, 'characters', 'a1b2c3d4.png'), png);

    await request(app).get('/data-assets/a1b2c3d4.png').expect(200);
    await request(app).get('/data-assets/characters/a1b2c3d4.png').expect(200).expect('Content-Type', /image\/png/);
    // 兼容只去一层前缀：更深的路径不认
    await request(app).get('/data-assets/characters/characters/a1b2c3d4.png').expect(404);
  });
});
