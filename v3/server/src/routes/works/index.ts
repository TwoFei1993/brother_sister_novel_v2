/**
 * works 路由组装配（设计 §6）：作品 CRUD + revision 乐观锁
 *
 * 挂载方式（协调者统一在 app.ts 执行）：app.use('/api', worksRouter)
 * 本 Router 挂在 /api 下，组内路径须自带 /works 前缀（与 core 组 use('/auth') 模式一致）。
 * 所有 async handler 经 wrap 包装（Express 4 不自动捕获 async rejection）。
 */
import {decisionSchema} from '@shared/manuscript/extraction/schema';
import {decide} from './graphDecision';
import {rebuildSchema} from '@shared/manuscript/policy';
import {rebuild} from './rebuild';
import { listTrash,purgeTrashSnapshot,restoreWork } from './trash';
import { requestCancelForWork } from '../llm/taskIndex';
import { Router } from 'express';

import { authRequired,requireAuthor } from '../../middleware/auth';
import { zodBody } from '../../middleware/validate';
import { mountDuanjuProject } from '../duanju/project';
import { mountDuanjuImages } from '../duanju/images';
import { mountDuanjuLab } from '../duanju/lab';
import { mountDuanjuExport } from '../duanju/export';
import { mountDuanjuMerge } from '../duanju/merge';
import { mountDuanjuQc } from '../duanju/qc';
import { mountDuanjuReview } from '../duanju/review';
import { mountDuanjuVideos } from '../duanju/videos';
import { commentsRouter } from './comments';
import { convertToDuanju } from './convert';
import { messagesRouter } from './messages';
import { fandomRouter } from './fandom';
import { presetPickPreviewRouter, presetPickRouter } from './preset-pick';
import {
  createWork,
  createWorkSchema,
  deleteWork,
  getWork,
  listWorks,
  updateWork,
  updateWorkSchema,
  wrap,
} from './works';

export const worksRouter = Router();

worksRouter.use(authRequired);
worksRouter.get('/trash',requireAuthor,wrap(listTrash));
worksRouter.post('/trash/:id/:snapshot',requireAuthor,wrap(restoreWork));
// 回收站的出口：彻底删除单个快照（短剧作品含视频可达 GB 级，否则磁盘只增不减）
worksRouter.delete('/trash/:id/:snapshot',requireAuthor,wrap(purgeTrashSnapshot));

worksRouter.get('/works', wrap(listWorks));
worksRouter.post('/works', zodBody(createWorkSchema), wrap(createWork));
worksRouter.get('/works/:id', wrap(getWork));
worksRouter.post('/works/:id/graph-decision',requireAuthor,zodBody(decisionSchema),wrap(async(req,res)=>{
  res.json(await decide(String(req.params.id),decisionSchema.parse(req.body)));
}));
worksRouter.post('/works/:id/rebuild',requireAuthor,zodBody(rebuildSchema),wrap(async(req,res)=>{
  res.json(await rebuild(String(req.params.id),rebuildSchema.parse(req.body)));
}));
worksRouter.patch('/works/:id', zodBody(updateWorkSchema), wrap(updateWork));
// 删书前先取消该书进行中的生成任务：否则任务继续烧模型额度，期间从回收站恢复作品后旧任务还会往里写
worksRouter.delete('/works/:id', requireAuthor,
  wrap(async (req, _res, next) => { await requestCancelForWork(req.params.id); next(); }),
  wrap(deleteWork));

// messages 子路由（JSONL 消息流，设计 §6）：读三窗口 + 写三操作，见 messages.ts
worksRouter.use('/works/:id/messages', messagesRouter);

// 同人原著资料导入（用户需求 2026-11-22）：联网搜索整理 → 世界书自动创建绑定，见 fandom.ts
worksRouter.use('/works/:id', fandomRouter);

// AI 预选主预设条目（用户需求 2026-11-24：AI 预选 → 人工调整），见 preset-pick.ts
worksRouter.use('/works/:id', presetPickRouter);
// 建书弹窗的 AI 预选预览（书还没建，书籍信息内联）——挂在同一前缀下
worksRouter.use('/works', presetPickPreviewRouter);

// comments 子路由（安卓 app 划线评论）：全量读 + 幂等 upsert + 删除，见 comments.ts
worksRouter.use('/works/:id/comments', commentsRouter);

// duanju 子路由（短剧模式）：project.json 读写 + 乐观锁，见 duanju/project.ts
mountDuanjuProject(worksRouter);
// duanju 生图（POST 生成+转存 / GET 产物流），见 duanju/images.ts
mountDuanjuImages(worksRouter);
// duanju 整集导出 zip（镜头表 md + 四宫格），见 duanju/export.ts
mountDuanjuExport(worksRouter);
mountDuanjuMerge(worksRouter);
mountDuanjuQc(worksRouter);
// duanju 成品视频回传（multer mp4/webm → shot.finalVideo），见 duanju/videos.ts
mountDuanjuVideos(worksRouter);
// duanju 审片意见（reviewNotes 增删改，审片页用），见 duanju/review.ts
mountDuanjuReview(worksRouter);
// duanju 试验台（测试生图的历史 / 云端生成 / 本地产物回流 / 删除），见 duanju/lab.ts
mountDuanjuLab(worksRouter);
// 小说 → 短剧一键转换（新建短剧作品，剧本=小说全文），见 convert.ts
worksRouter.post('/works/:id/convert-to-duanju', wrap(convertToDuanju));
