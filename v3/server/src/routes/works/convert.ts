import { describeItem, ItemAssetSchema } from '@shared/assets/item';
import { WorldbookAssetSchema } from '@shared/worldbook';
import { FactionAssetSchema } from '@shared/assets/faction';
/** 原文按章切片，角色只复制文字档案，不共享可变短剧数据。 */
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import type { RequestHandler } from 'express';

import { HttpError } from '../../middleware/validate';
import { readJson, writeJsonAtomic } from '../../storage/store';
import { assertSafeId, workFile, worksDir, wrap } from './works';
import { DEFAULT_TARGET_EPISODES, newDuanjuProject } from '@shared/duanju';
import type { Work } from '@shared/work';

import { conversionRequest, conversionLimit as MAX_CHARS, scriptText } from '@shared/hooks/adaptation';
import { effectiveAssetIds, readAsset } from '../../services/novel-gen/assets';
import type { CharacterAsset } from '@shared/card';

/** 章节 = messages.jsonl 中 role=assistant 且带 chapter 元数据的消息（与 export-novels.mjs 同口径）。
 *  异步读：长篇的 messages.jsonl 可达数十 MB，同步读会卡住事件循环（其他请求与生成进度全停）。 */
async function extractChapters(workId: string): Promise<Array<{ index: number; title: string; content: string }>> {
  const file = resolve(worksDir(), workId, 'messages.jsonl');
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return [];
  }
  const out: Array<{ index: number; title: string; content: string }> = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let m: { role?: string; chapter?: { index?: number; title?: string }; content?: string };
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.role !== 'assistant' || !m.chapter) continue;
    const content = (m.content ?? '').trim();
    if (!content) continue;
    out.push({ index: m.chapter.index ?? 0, title: m.chapter.title ?? `第 ${m.chapter.index ?? '?'} 章`, content });
  }
  return out.sort((a, b) => a.index - b.index);
}

export const convertToDuanju: RequestHandler = async (req, res) => {
  const id = req.params.id;
  assertSafeId(id);
  const source = (await readJson<Work>(workFile(id))) ?? null;
  if (!source) throw new HttpError(404, '作品不存在');
  if (source.mode !== 'novel') throw new HttpError(400, '只有小说作品可以转为短剧');

  const chapters = await extractChapters(id);
  if (chapters.length === 0) throw new HttpError(400, '该作品还没有章节正文——先在小说里生成/写入正文');
  const range = Object.keys(req.body ?? {}).length ? conversionRequest.parse(req.body) : undefined;
  const selected = range ? chapters.filter(c => c.index >= range.first && c.index <= range.last) : chapters;
  if (range && (selected[0]?.index !== range.first || selected.at(-1)?.index !== range.last)) {
    throw new HttpError(400, '所选章节不存在，请刷新后重试');
  }
  const fullText = scriptText(selected);
  if (fullText.length > MAX_CHARS) {
    throw new HttpError(
      400,
      `正文超长（${fullText.length} 字，上限 10 万）——AI 拆解装不下整部长篇，请分卷转换或删减后重试`,
    );
  }

  const now = Date.now();
  const last = selected[selected.length - 1].index;
  const ids = (kind: Parameters<typeof effectiveAssetIds>[1]) =>
    range?.inherit ? effectiveAssetIds(source, kind, last) : [];
  const suffix = selected.length === chapters.length ? '' : `·第${selected[0].index}至${last}章`;
  const work: Work = {
    id: randomUUID(),
    revision: 1,
    title: `${source.title}·短剧版${suffix}`,
    mode: 'duanju',
    genre: source.genre,
    characterIds: [],
    worldbookIds: [],
    factionIds: [],
    itemIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: source.settings,
    voiceMap: source.voiceMap ?? {},
    stats: { messageCount: 0, chapterCount: 0, charCount: 0 },
    createdAt: now,
    updatedAt: now,
  };


  const project = newDuanjuProject({ targetEpisodes: DEFAULT_TARGET_EPISODES, style: '动漫风', protagonists: '' }, now);
  const missing: string[] = [];
  for (const cid of ids('character')) {
    const asset = await readAsset<CharacterAsset>('characters', cid);
    if (!asset || asset.id !== cid || !asset.name?.trim()) { missing.push(cid); continue; }
    const profile = [asset.card?.data?.description, asset.bio].filter(Boolean).join('\n').slice(0, 1500);
    project.characters.push({
      id: randomUUID(), name: asset.name, profile, sheetImages: [], updatedAt: now,
      voiceId: work.voiceMap[cid] || work.voiceMap[asset.name] || undefined,
    });
  }
  // 复制快照，避免短剧产生不可解除的跨作品绑定。仅带入常驻或在选段命中的世界书条目。
  const background:string[] = [];
  for (const key of ids('item')) {
    const it = ItemAssetSchema.safeParse(await readAsset('items', key));
    if (!it.success || it.data.id !== key) { missing.push(key); continue; }
    (project.props ??= []).push({id:randomUUID(),name:it.data.name,spec:describeItem(it.data),images:[],updatedAt:now});
  }
  for (const key of ids('faction')) {
    const f = FactionAssetSchema.safeParse(await readAsset('factions',key));
    if (!f.success || f.data.id!==key) { missing.push(key); continue; }
    if (fullText.includes(f.data.name)) background.push(f.data.name+'：'+f.data.description.slice(0,200));
  }
  for (const key of ids('worldbook')) {
    const b = WorldbookAssetSchema.safeParse(await readAsset('worldbooks',key));
    if (!b.success || b.data.id!==key) { missing.push(key); continue; }
    for (const e of Object.values(b.data.raw.entries)) {
      if (!e.disable && (e.constant || e.key?.some(k=>k && fullText.includes(k)))) {
        background.push((e.content || '').slice(0,200));
      }
    }
  }
  const prior = chapters[chapters.indexOf(selected[0]) - 1];
  project.protagonists = [
    prior ? '上卷结尾，仅供衔接，不重复改编：' + prior.content.slice(-500) : '',
    project.characters.map(c => c.name + '：' + c.profile.slice(0, 180)).join('\n').slice(0,900),
    ...background,
  ].filter(Boolean).join('\n').slice(0, 2000);
  // 小说全文即「原文」：scope=full 表示各集从原文切片改编（分集剧本，设计共识 2026-11-26 第 3.3 节）
  project.script = { source: 'pasted', text: fullText, confirmed: true, scope: 'full', updatedAt: now };
  await writeJsonAtomic(join(worksDir(), work.id, 'duanju', 'project.json'), project);

  try {
    await writeJsonAtomic(workFile(work.id), work);
  } catch (err) {
    // work.json 写不下去（磁盘满等）：把刚建的目录收掉。否则留下一个书架不显示、没有出口的
    // 孤儿目录（里面是含全文剧本的 project.json），没人清理、随备份膨胀
    await rm(join(worksDir(), work.id), { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
  res.status(201).json({ work, missing });
};
