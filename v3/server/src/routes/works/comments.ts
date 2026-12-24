/**
 * comments 路由（安卓 app Phase1 划线评论）：JSONL 存储 data/works/<id>/comments.jsonl
 *
 * 读：GET / 全量（单用户量级小，不做分页）；读者只得上架作品，未上架 404（与 getWork 同一口径）。
 * 写：POST = 按 id 幂等 upsert。author 由服务端按登录态覆盖（客户端自填的 uid/name 一律作废）；
 *     更新已存在的评论只允许原评论作者本人或作者（Phase1 旧数据无 author，视为作者本人），否则 403；
 *     新建不限。DELETE /:cid 同一归属规则：作者可删任何评论，读者只能删自己发的（能发就应当能删）。
 * 不联动 stats（评论不进章数/字数口径）。
 */
import { join } from 'node:path';
import type { Request, RequestHandler } from 'express';
import { Router } from 'express';

import { HttpError, zodBody } from '../../middleware/validate';
import { withWorkLock } from '../../middleware/writer';
import { appendLine, readAll, rewriteAll } from '../../storage/jsonl';
import { CommentSchema, type Comment } from '@shared/comment';
import { dataDir } from '../core/paths';
import { findUserById } from '../../services/users';
import { isPublished } from './reader-view';
import { assertSafeId, readWork, wrap, worksDir } from './works';

/** Phase1 旧数据评论无 author：当时的唯一使用者就是作者，归属视为作者账号 */
const LEGACY_OWNER_UID = 'author';

function commentsFile(id: string): string {
  return join(worksDir(), id, 'comments.jsonl');
}

/** 评论署名形状（Comment.author 在 schema 里可选，服务端覆盖后必定存在） */
type CommentAuthor = NonNullable<Comment['author']>;

/** 当前登录用户的署名（服务端覆盖，防客户端冒充他人/作者发评论） */
async function authorOf(req: Request): Promise<CommentAuthor> {
  const auth = req.auth;
  if (!auth) throw new HttpError(401, '未登录');
  const user = await findUserById(dataDir(), auth.uid);
  const name = user?.displayName || user?.username || (auth.role === 'author' ? '作者' : '读者');
  return { uid: auth.uid, name };
}

/** 作品存在性 + 读者上架判定：读者访问未上架作品 → 404 */
async function assertReadable(req: Request, id: string): Promise<void> {
  const work = await readWork(id);
  if (req.auth?.role === 'reader' && !isPublished(work)) throw new HttpError(404, '作品不存在');
}

/** 能否改动这条评论：作者角色，或原评论作者本人（旧数据无 author，视为作者本人） */
function canManage(comment: Comment, req: Request): boolean {
  if (req.auth?.role === 'author') return true;
  return (comment.author?.uid ?? LEGACY_OWNER_UID) === req.auth?.uid;
}

export const listComments: RequestHandler = async (req, res) => {
  const id = req.params.id;
  assertSafeId(id);
  await assertReadable(req, id);
  res.json({ comments: await readAll<Comment>(commentsFile(id)) });
};

export const upsertComment: RequestHandler = async (req, res) => {
  const id = req.params.id;
  assertSafeId(id);
  const author = await authorOf(req);
  const comment: Comment = { ...req.body, author };
  await withWorkLock(id, async () => {
    await assertReadable(req, id);
    const file = commentsFile(id);
    const all = await readAll<Comment>(file);
    const idx = all.findIndex((c) => c.id === comment.id);
    if (idx >= 0) {
      if (!canManage(all[idx], req)) throw new HttpError(403, '只能修改自己的评论');
      all[idx] = comment;
      await rewriteAll(file, all);
    } else {
      all.push(comment);
      await appendLine(file, comment);
    }
  });
  res.json({ ok: true });
};

/** 删除评论：归属规则同上——本人或作者 */
export const deleteComment: RequestHandler = async (req, res) => {
  const id = req.params.id;
  assertSafeId(id);
  const cid = req.params.cid;
  await withWorkLock(id, async () => {
    await assertReadable(req, id);
    const file = commentsFile(id);
    const all = await readAll<Comment>(file);
    const target = all.find((c) => c.id === cid);
    if (!target) throw new HttpError(404, '评论不存在');
    if (!canManage(target, req)) throw new HttpError(403, '只能删除自己的评论');
    await rewriteAll(file, all.filter((c) => c.id !== cid));
  });
  res.json({ ok: true });
};

export const commentsRouter = Router({ mergeParams: true });

commentsRouter.get('/', wrap(listComments));
commentsRouter.post('/', zodBody(CommentSchema), wrap(upsertComment));
commentsRouter.delete('/:cid', wrap(deleteComment));
