/**
 * 短剧整集导出（共识 D8 / 实施计划 T3.5）：GET /works/:id/duanju/export/:episodeId
 *
 * zip 流式响应：镜头表.md（镜头号/景别/运镜/站位/动作/台词/声音/视频提示词）
 * + 全部四宫格图（E{集}-S{镜头}.png，与即梦回传对应）。archiver 即时打包不落盘。
 */
import { createReadStream, existsSync } from 'node:fs';
import type { RequestHandler, Response } from 'express';

import { ZipArchive } from 'archiver';

import { HttpError } from '../../middleware/validate';
import { logger } from '../../middleware/logger';
import type { DuanjuEpisode, DuanjuProject, DuanjuShot } from '@shared/duanju';
import { scriptScopeOf } from '@shared/duanju';
import { assertSafeId, wrap } from '../works/works';
import { readDuanjuProject } from './project';
import { duanjuMediaPath } from './media/safe-path';

/** markdown 转义（表格内竖线） */
const esc = (s: string): string => s.replace(/\|/g, '\\|');

/** 输入流先挂 error 监听再交给 archiver（archiver 内部也会挂，这里不依赖其队列时序）：
 *  读图失败时中止打包并掐断响应，不让流上的 error 变成未捕获异常 */
function appendFile(archive: ZipArchive, res: Response, file: string, name: string): void {
  const stream = createReadStream(file);
  stream.once('error', (err) => {
    logger.warn({ err, file }, '导出读图失败');
    try { archive.abort(); } catch { /* 已中止 */ }
    res.destroy();
  });
  archive.append(stream, { name });
}

function shotRow(shot: DuanjuShot, videoPrompt: string): string {
  return [
    `S${String(shot.index).padStart(2, '0')}`,
    esc(shot.shotSize),
    esc(shot.cameraMove),
    esc(shot.staging),
    esc(`${shot.actionStart} → ${shot.actionEnd}`),
    esc(shot.dialog),
    esc(videoPrompt.replace(/\n/g, ' ')),
  ].join(' | ');
}

export const exportDuanjuEpisode: RequestHandler = async (req, res, next) => {
  try {
    const id = req.params.id;
    assertSafeId(id);
    const episodeId = req.params.episodeId;
    const project = await readDuanjuProject(id);
    const episode = project.episodes.find((e) => e.id === episodeId);
    if (!episode) throw new HttpError(404, '集不存在');
    const shots = project.shots
      .filter((s) => s.episodeId === episodeId)
      .sort((a, b) => a.index - b.index);

    const md = buildMarkdown(project, episode, shots);

    // 先解析并校验全部图片路径（project 内 path 是客户端可写的自由字符串：目录包含 + 扩展名
    // 白名单，越界即 400），再开始流式响应——响应一旦开始就只能掐断，不能再回 JSON 错误
    const entries: Array<{ file: string; name: string }> = [];
    for (const shot of shots) {
      const base = `E${episode.index}-S${String(shot.index).padStart(2, '0')}`;
      const frames = shot.frames ?? [];
      if (frames.length > 0) {
        // 分帧模式：逐帧导出（F1-F4 与即梦画板顺序对应）
        for (const f of frames) entries.push({ file: duanjuMediaPath(id, f.image.path), name: `${base}-F${f.index}.png` });
      } else if (shot.gridImage) {
        // 旧整图模式（兼容）
        entries.push({ file: duanjuMediaPath(id, shot.gridImage.path), name: `${base}.png` });
      }
    }

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', () => {
      // P2 修复：中止打包并掐断响应流——已 pipe 的 archiver 继续写会污染 JSON 错误响应
      try { archive.abort(); } catch { /* 已中止 */ }
      res.destroy();
      if (!res.headersSent) res.status(500).json({ error: '打包失败' });
    });
    // P2 修复：客户端中断下载时中止打包（原先服务器仍读完全部图片流）
    let finalized = false;
    res.on('close', () => {
      if (!finalized) { try { archive.abort(); } catch { /* 已中止 */ } }
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`E${episode.index}-${episode.title}.zip`)}`,
    );
    archive.pipe(res);
    archive.append(md, { name: `E${episode.index}-镜头表.md` });
    for (const entry of entries) {
      if (existsSync(entry.file)) appendFile(archive, res, entry.file, entry.name);
    }
    finalized = true;
    await archive.finalize();
  } catch (err) {
    next(err);
  }
};

/** 与 client buildVideoPrompt 同构的提示词（server 侧独立实现，避免跨端 import） */
function videoPromptOf(shot: DuanjuShot, project: DuanjuProject): string {
  const chars = shot.characterIds
    .map((cid) => project.characters.find((c) => c.id === cid)?.name)
    .filter((n): n is string => !!n);
  const scene = project.scenes.find((s) => s.id === shot.sceneId)?.name;
  return [
    '以分镜参考图按顺序生成视频（图生视频，画板/图片顺序即时间顺序）',
    `人物：${chars.join('、') || '（按图）'}；场景：${scene ?? '按图'}`,
    `景别：${shot.shotSize}；运镜：${shot.cameraMove}；站位：${shot.staging}`,
    `动作：从「${shot.actionStart}」到「${shot.actionEnd}」，动作自然衔接`,
    shot.dialog ? `对白：「${shot.dialog}」` : '无对白',
    `画风：${project.style}，与参考图保持一致`,
  ].join('\n');
}

/** 本集的分集剧本正文：集上的 script；「只有第 1 集」的作品第 1 集即原文（性质没显式保存时按原文推断，与客户端同一规则）；都没有返回空 */
function episodeScriptOf(project: DuanjuProject, episode: DuanjuEpisode): string {
  if (episode.script?.trim()) return episode.script;
  if (episode.index === 1 && scriptScopeOf(project) === 'episode1') return project.script.text.trim() ? project.script.text : '';
  return '';
}

/** 镜头表：有分集剧本时正文在最前（拆镜头读的就是它），其后是镜头表 */
function buildMarkdown(project: DuanjuProject, episode: DuanjuEpisode, shots: DuanjuShot[]): string {
  const lines: string[] = [
    `# 第 ${episode.index} 集《${episode.title}》镜头表`,
    '',
    `> 项目：${project.style} · 生成时间：${new Date().toLocaleString('zh-CN')}`,
    '',
    ...(episodeScriptOf(project, episode) ? ['## 本集剧本', '', episodeScriptOf(project, episode), ''] : []),
    '## 镜头表',
    '',
    '| 镜头 | 景别 | 运镜 | 站位 | 动作 | 台词 | 声音 | 即梦提示词 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const shot of shots) lines.push(`| ${shotRow(shot, videoPromptOf(shot, project))} |`);
  lines.push('', '## 即梦操作步骤', '');
  lines.push('1. 打开即梦（jimeng.jianying.com）→ 图片生视频');
  lines.push('2. 上传本包 E-S 编号的分镜图（分帧镜头为 F1-F4 顺序），粘贴对应行提示词');
  lines.push('3. 生成后导出视频，回 App 镜头卡「上传成品」归档');
  return lines.join('\n');
}

export function mountDuanjuExport(router: import('express').Router): void {
  router.get('/works/:id/duanju/export/:episodeId', wrap(exportDuanjuEpisode));
}
