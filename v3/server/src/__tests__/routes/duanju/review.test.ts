/**
 * 审片意见路由测试（2026-12-11 审片页）：新增/改状态/删除 + 目标实体校验 + revision 前进
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';

import { worksRouter } from '../../../routes/works';
import { signToken } from '../../../middleware/auth';
import { HttpError } from '../../../middleware/validate';

process.env.ACCESS_PASSWORD = 'test123';

function testApp(): Express {
  const app = express();
  app.use(express.json());
  app.use('/api', worksRouter);
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: '内部错误' });
  });
  return app;
}

function authed(app: Express) {
  const cookie = `token=${signToken()}`;
  return {
    get: (url: string) => request(app).get(url).set('Cookie', cookie),
    post: (url: string) => request(app).post(url).set('Cookie', cookie),
    patch: (url: string) => request(app).patch(url).set('Cookie', cookie),
    del: (url: string) => request(app).delete(url).set('Cookie', cookie),
  };
}

let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-duanju-review-'));
  process.env.DATA_DIR = root;
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

/** 造一个带 episode(ep1) + shot(shot-x1) 的短剧项目 */
async function seed(app: Express): Promise<{ workId: string }> {
  const res = await authed(app).post('/api/works').send({ title: 't', mode: 'duanju', genre: 'x' });
  const workId = res.body.id as string;
  const p1 = await authed(app).patch(`/api/works/${workId}/duanju`).send({
    revision: 1,
    script: { source: 'manual', text: '剧本', confirmed: true, updatedAt: 1 },
  });
  const p2 = await authed(app).patch(`/api/works/${workId}/duanju`).send({
    revision: p1.body.revision,
    episodes: [{ id: 'ep1', index: 1, title: '第一集', synopsis: 's' }],
  });
  await authed(app).patch(`/api/works/${workId}/duanju`).send({
    revision: p2.body.revision,
    shots: [{
      id: 'shot-x1', episodeId: 'ep1', index: 1, shotSize: '中景', cameraMove: '固定',
      actionStart: '', actionEnd: '', staging: '', dialog: '', gridPrompt: 'p',
      characterIds: [], updatedAt: 1,
    }],
  });
  return { workId };
}

describe('duanju 审片意见', () => {
  it('新增 → reviewNotes 落库 + revision 前进 + 返回最新 project', async () => {
    const app = testApp();
    const { workId } = await seed(app);
    const before = await authed(app).get(`/api/works/${workId}/duanju`);
    const rev0 = before.body.revision as number;

    const res = await authed(app).post(`/api/works/${workId}/duanju/review`).send({
      targetType: 'shot', targetId: 'shot-x1', timeSec: 3.42, frameNo: 82, text: '剑不见了',
    });
    expect(res.status).toBe(201);
    expect(res.body.note.text).toBe('剑不见了');
    expect(res.body.note.status).toBe('open');
    expect(res.body.note.id).toBeTruthy();
    expect((res.body.project.reviewNotes as unknown[]).length).toBe(1);
    expect(res.body.project.revision).toBe(rev0 + 1);
  });

  it('目标实体不存在 → 404', async () => {
    const app = testApp();
    const { workId } = await seed(app);
    const res = await authed(app).post(`/api/works/${workId}/duanju/review`).send({
      targetType: 'episode', targetId: 'ep-none', timeSec: 0, frameNo: 0, text: 'x',
    });
    expect(res.status).toBe(404);
  });

  it('校验失败（空文本/坏枚举）→ 400', async () => {
    const app = testApp();
    const { workId } = await seed(app);
    const res1 = await authed(app).post(`/api/works/${workId}/duanju/review`).send({
      targetType: 'shot', targetId: 'shot-x1', timeSec: 0, frameNo: 0, text: '',
    });
    expect(res1.status).toBe(400);
    const res2 = await authed(app).post(`/api/works/${workId}/duanju/review`).send({
      targetType: 'clip', targetId: 'shot-x1', timeSec: 0, frameNo: 0, text: 'x',
    });
    expect(res2.status).toBe(400);
  });

  it('标已修复 → 改回 → 删除', async () => {
    const app = testApp();
    const { workId } = await seed(app);
    const created = await authed(app).post(`/api/works/${workId}/duanju/review`).send({
      targetType: 'episode', targetId: 'ep1', timeSec: 1.5, frameNo: 36, text: '月亮方向反了',
    });
    const noteId = created.body.note.id as string;

    const fixed = await authed(app).patch(`/api/works/${workId}/duanju/review/${noteId}`).send({ status: 'fixed' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.project.reviewNotes[0].status).toBe('fixed');

    const reopened = await authed(app).patch(`/api/works/${workId}/duanju/review/${noteId}`).send({ status: 'open' });
    expect(reopened.body.project.reviewNotes[0].status).toBe('open');

    const removed = await authed(app).del(`/api/works/${workId}/duanju/review/${noteId}`);
    expect(removed.status).toBe(200);
    expect(removed.body.project.reviewNotes.length).toBe(0);
  });

  it('删除不存在的意见 → 404', async () => {
    const app = testApp();
    const { workId } = await seed(app);
    const res = await authed(app).del(`/api/works/${workId}/duanju/review/nope`);
    expect(res.status).toBe(404);
  });
});
