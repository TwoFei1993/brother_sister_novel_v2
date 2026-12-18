import type { RequestHandler } from 'express';
import { deliverySchema, deliveryStamp } from '@shared/duanju/delivery';
import { HttpError } from '../../../middleware/validate';
import { withWorkLock } from '../../../middleware/writer';
import { writeJsonAtomic } from '../../../storage/store';
import { assertSafeId } from '../../works/works';
import { duanjuFile, readDuanjuProject } from '../project';
import { assertReviewable } from './assertMergeReady';

export const confirmDelivery: RequestHandler = async (req, res) => {
  const { id, episodeId } = req.params;
  assertSafeId(id);
  const { revision, shotIds } = deliverySchema.parse(req.body);
  const project = await withWorkLock(id, async () => {
    const p = await readDuanjuProject(id);
    if (p.revision !== revision) throw new HttpError(409, '作品已更新，请刷新后核对最新版本');
    assertReviewable(p, episodeId);
    const expected = p.shots.filter(s => s.episodeId === episodeId);
    const checked = new Set(shotIds);
    if (checked.size !== expected.length || checked.size !== shotIds.length || expected.some(s => !checked.has(s.id))) {
      throw new HttpError(422, '请核对本集全部镜头，不能遗漏或重复');
    }
    p.deliveryReviews = { ...p.deliveryReviews, [episodeId]: deliveryStamp(p, episodeId) };
    p.revision++;
    p.updatedAt = Date.now();
    await writeJsonAtomic(duanjuFile(id), p);
    return p;
  });
  res.json(project);
};
