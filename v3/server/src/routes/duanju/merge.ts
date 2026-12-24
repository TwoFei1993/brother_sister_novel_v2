/** 整集成片要求全镜、审查、媒体及实测时长均通过。 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { RequestHandler } from 'express';
import type { DuanjuProject } from '@shared/duanju';
import { HttpError } from '../../middleware/validate';
import { logger } from '../../middleware/logger';
import { withWorkLock } from '../../middleware/writer';
import { checkMediaSpace } from '../../storage/media';
import { writeJsonAtomic } from '../../storage/store';
import { assertSafeId, worksDir, wrap } from '../works/works';
import { duanjuFile, readDuanjuProject } from './project';
import { assertMergeReady } from './media/assertMergeReady';
import { mergeFingerprint, type SourcePaths } from './media/fingerprint';
import { checkSources, timeline } from './media/timeline';
import { encode } from './media/encode';

const running = new Set<string>();

/**
 * 锁内重读并按素材指纹判定是否接收成片：指纹一致就写回，并把 revision 置为当前值 +1
 * （无关改动——审片意见、归档图片、只改 revision——不再作废几分钟的合成；换了素材才作废）。
 */
async function saveResult(id:string, episodeId:string, paths:SourcePaths, before:string, path:string) {
  return withWorkLock(id, async () => {
    const cur = await readDuanjuProject(id);
    const ep = cur.episodes.find(e=>e.id===episodeId);
    if (!ep) throw new HttpError(409,'本集已不存在，本次未写入成片。');
    const shots = cur.shots.filter(s=>s.episodeId===episodeId).sort((a,b)=>a.index-b.index);
    if (await mergeFingerprint(cur, ep, shots, paths) !== before) {
      throw new HttpError(409,'合成期间本集素材已变化，请刷新后重新核对。本次未替换原成片。');
    }
    ep.mergedVideo = { path, mergedAt:Date.now() };
    cur.updatedAt = Date.now();
    cur.revision++;
    await writeJsonAtomic(duanjuFile(id),cur);
    return cur;
  });
}

async function merge(id:string, episodeId:string) {
  const project = await readDuanjuProject(id);
  const episode = project.episodes.find(e=>e.id===episodeId);
  if (!episode) throw new HttpError(404,'集不存在');
  const shots = project.shots.filter(s=>s.episodeId===episodeId).sort((a,b)=>a.index-b.index);
  const root = join(worksDir(),id);
  const paths = await checkSources(root,shots);
  await assertMergeReady(project,episodeId);
  for (const cmd of ['ffmpeg','ffprobe']) {
    await promisify(execFile)(cmd,['-version'],{timeout:8000})
      .catch(()=>{throw new HttpError(500,`服务器未安装 ${cmd}，请安装完整 FFmpeg 工具集`);});
  }
  const plan = await timeline(project,shots,paths);
  const fingerprint = await mergeFingerprint(project, episode, shots, paths);
  const folder = join(root,'duanju','videos');
  await checkMediaSpace(folder, Math.max(16, Math.ceil(plan.duration * 1.5)) * 1024 * 1024);
  await checkMediaSpace(tmpdir(),Math.max(1,plan.cues.length) * 1024 * 1024);
  const dir = await mkdtemp(join(tmpdir(),'duanju-merge-'));
  try {
    const path = `duanju/videos/merged-E${episode.index}-${randomUUID()}.mp4`;
    const output = join(root,path);
    const ttsVoiced = await encode(plan,dir,output);
    const updated = await saveResult(id,episodeId,paths,fingerprint,path).catch(async err=>{
      await unlink(output).catch(e=>logger.warn({err:e},'未引用成片清理失败'));
      throw err;
    });
    return {ok:true,path,project:updated,shots:shots.length,durationSec:Math.round(plan.duration),
      subtitles:plan.cues.length,ttsVoiced,warnings:[...new Set(plan.warnings)]};
  } finally {
    await rm(dir,{recursive:true,force:true,maxRetries:2}).catch(err=>logger.warn({err},'合成临时目录清理失败'));
  }
}

export const mergeDuanjuEpisode: RequestHandler = async (req,res,next) => {
  const id = req.params.id;
  const episodeId = req.params.episodeId;
  const key = JSON.stringify([id,episodeId]);
  if (running.has(key)) return next(new HttpError(409,'本集正在合成，请勿重复提交'));
  running.add(key);
  try {
    assertSafeId(id);
    res.json(await merge(id,episodeId));
  } catch (err) {
    next(err);
  } finally {
    running.delete(key);
  }
};

export function mountDuanjuMerge(router: import('express').Router): void {
  router.post('/works/:id/duanju/merge/:episodeId', wrap(mergeDuanjuEpisode));
}
