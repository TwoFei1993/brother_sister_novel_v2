import { z } from 'zod';

// 只读历史数据。按使用的字段校验，兼容旧版缺少新增字段的记录。
export const message = z.object({
  role: z.string(), content: z.string(), chapter: z.object({ index:z.number() }).nullish(),
});
const settings = z.object({
  rollingSummary:z.string().optional(), summaryUpTo:z.number().optional(),
  characterState:z.string().optional(), foreshadows:z.array(z.object({plantedAt:z.number()})).optional(),
});
export const work = z.object({mode:z.string(), settings:settings.optional()});
export const project = z.object({
  characters:z.array(z.object({
    id:z.string(), profile:z.string(), refImageId:z.string().nullish(),
    sheetImages:z.array(z.object({id:z.string()})),
  })),
  scenes:z.array(z.object({id:z.string(), spec:z.string()})),
  shots:z.array(z.object({characterIds:z.array(z.string()).default([]), sceneId:z.string().nullish()})),
});

export function inspectNovel(messages:z.infer<typeof message>[], data:z.infer<typeof settings> = {}) {
  let chapters = 0, discontinuities = 0, duplicates = 0, empty = 0, repeats = 0, chars = 0;
  const bodies = new Set<string>();
  const indexes = new Set<number>();
  let last: number | undefined;
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.chapter) continue;
    chapters++;
    const index = m.chapter.index;
    if (last !== undefined && index !== last + 1) discontinuities++;
    indexes.add(index);
    last = index;
    const body = m.content.replace(/^#+[^\n]*\n/, '').replace(/\s/g, '');
    chars += body.length;
    if (!body) empty++;
    else if (bodies.has(body)) duplicates++;
    bodies.add(body);
    const paragraphs = m.content.split(/\r?\n/).map(p => p.trim()).filter(p => p.length >= 40);
    repeats += paragraphs.length - new Set(paragraphs).size;
  }
  const cursor = data.summaryUpTo ?? 0;
  return {
    chapters, chars, empty, duplicates, discontinuities, repeats,
    longBooks: Number(chapters >= 10),
    withState: Number(chapters >= 10 && Boolean(data.characterState?.trim())),
    withSummary: Number(chapters >= 10 && Boolean(data.rollingSummary?.trim())),
    invalidCursor: Number(cursor > messages.length || cursor < 0 || (cursor > 0 && !data.rollingSummary?.trim())),
    missingForeshadowChapter: data.foreshadows?.filter(f => !indexes.has(f.plantedAt)).length ?? 0,
  };
}

export function inspectShots({characters, scenes, shots}: z.infer<typeof project>) {
  const cast = new Set(characters.map(c => c.id));
  const locations = new Set(scenes.map(s => s.id));
  return {
    shots: shots.length, characters: characters.length, scenes: scenes.length,
    invalidCharacter: shots.filter(s => s.characterIds.some(id => !cast.has(id))).length,
    invalidScene: shots.filter(s => s.sceneId && !locations.has(s.sceneId)).length,
    unboundScene: shots.filter(s => !s.sceneId).length,
    invalidPortrait: characters.filter(c => c.refImageId && !c.sheetImages.some(i => i.id === c.refImageId)).length,
    noProfile: characters.filter(c => !c.profile.trim()).length,
    noSceneSpec: scenes.filter(s => !s.spec.trim()).length,
  };
}
