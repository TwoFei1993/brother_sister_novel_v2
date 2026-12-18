/**
 * 审片意见路由（2026-12-11 审片页）：project.json reviewNotes 数组的增删改。
 *
 * POST   /works/:id/duanju/review           新增意见（时间戳+帧号由播放器带）
 * PATCH  /works/:id/duanju/review/:noteId  改内容 / 标已修复（lemo-animi 审片机制：逐条修到通过）
 * DELETE /works/:id/duanju/review/:noteId  删除意见
 *
 * 写路径与 videos.ts 同款：withWorkLock 内改数组 → revision+1 → 原子写 → 返回最新 project
 * （客户端 store.adopt 直接吃最新 project，零额外请求）。
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { z } from 'zod';

import { HttpError, zodBody } from '../../middleware/validate';
import { withWorkLock } from '../../middleware/writer';
import { readJson, writeJsonAtomic } from '../../storage/store';
import type { DuanjuProject, ReviewNote } from '@shared/duanju';
import { assertSafeId, wrap } from '../works/works';
import { duanjuFile } from './project';
import { confirmDelivery } from './media/deliveryReview';

const createSchema = z.strictObject({
  targetType: z.enum(['episode', 'shot']),
  targetId: z.string().min(1),
  timeSec: z.number().nonnegative().max(24 * 3600),
  frameNo: z.number().int().nonnegative().max(2_000_000),
  text: z.string().min(1).max(2000),
});

const updateSchema = z.strictObject({
  text: z.string().min(1).max(2000).optional(),
  status: z.enum(['open', 'fixed']).optional(),
});

/** 目标实体必须存在——防止单词输入错误的 id 造出孤儿意见 */
function assertTargetExists(project: DuanjuProject, targetType: ReviewNote['targetType'], targetId: string): void {
  const ok =
    targetType === 'episode'
      ? project.episodes.some((e) => e.id === targetId)
      : project.shots.some((s) => s.id === targetId);
  if (!ok) throw new HttpError(404, targetType === 'episode' ? '集不存在' : '镜头不存在');
}

function readNotes(project: DuanjuProject): ReviewNote[] {
  // readJson 不跑 zod：旧数据缺 reviewNotes 字段 → undefined（防御见 shared/duanju/review.ts 注释）
  return project.reviewNotes ?? [];
}

export const createReviewNote: RequestHandler = async (req, res, next) => {
  try {
    const id = req.params.id;
    assertSafeId(id);
    const body = req.body as z.infer<typeof createSchema>;
    const { project, note } = await withWorkLock(id, async (): Promise<{ project: DuanjuProject; note: ReviewNote }> => {
      const cur = await readJson<DuanjuProject>(duanjuFile(id));
      if (!cur) throw new HttpError(404, '短剧项目不存在');
      assertTargetExists(cur, body.targetType, body.targetId);
      const now = Date.now();
      const note: ReviewNote = { id: randomUUID(), status: 'open', createdAt: now, updatedAt: now, ...body };
      cur.reviewNotes = [...readNotes(cur), note];
      cur.updatedAt = now;
      cur.revision += 1;
      await writeJsonAtomic(duanjuFile(id), cur);
      return { project: cur, note };
    });
    res.status(201).json({ note, project });
  } catch (err) {
    next(err);
  }
};

export const updateReviewNote: RequestHandler = async (req, res, next) => {
  try {
    const id = req.params.id;
    assertSafeId(id);
    const noteId = String(req.params.noteId ?? '');
    const body = req.body as z.infer<typeof updateSchema>;
    const project = await withWorkLock(id, async (): Promise<DuanjuProject> => {
      const cur = await readJson<DuanjuProject>(duanjuFile(id));
      if (!cur) throw new HttpError(404, '短剧项目不存在');
      const notes = readNotes(cur);
      const note = notes.find((n) => n.id === noteId);
      if (!note) throw new HttpError(404, '意见不存在');
      if (body.text !== undefined) note.text = body.text;
      if (body.status !== undefined) note.status = body.status;
      note.updatedAt = Date.now();
      cur.updatedAt = Date.now();
      cur.revision += 1;
      await writeJsonAtomic(duanjuFile(id), cur);
      return cur;
    });
    res.json({ project });
  } catch (err) {
    next(err);
  }
};

export const deleteReviewNote: RequestHandler = async (req, res, next) => {
  try {
    const id = req.params.id;
    assertSafeId(id);
    const noteId = String(req.params.noteId ?? '');
    const project = await withWorkLock(id, async (): Promise<DuanjuProject> => {
      const cur = await readJson<DuanjuProject>(duanjuFile(id));
      if (!cur) throw new HttpError(404, '短剧项目不存在');
      const notes = readNotes(cur);
      if (!notes.some((n) => n.id === noteId)) throw new HttpError(404, '意见不存在');
      cur.reviewNotes = notes.filter((n) => n.id !== noteId);
      cur.updatedAt = Date.now();
      cur.revision += 1;
      await writeJsonAtomic(duanjuFile(id), cur);
      return cur;
    });
    res.json({ project });
  } catch (err) {
    next(err);
  }
};

export function mountDuanjuReview(router: Router): void {
  router.post('/works/:id/duanju/delivery/:episodeId', wrap(confirmDelivery));
  router.post('/works/:id/duanju/review', zodBody(createSchema), wrap(createReviewNote));
  router.patch('/works/:id/duanju/review/:noteId', zodBody(updateSchema), wrap(updateReviewNote));
  router.delete('/works/:id/duanju/review/:noteId', wrap(deleteReviewNote));
}
