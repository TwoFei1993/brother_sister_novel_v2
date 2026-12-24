import { z } from 'zod';

export const conversionRequest = z.strictObject({
  first: z.number().int().positive(),
  last: z.number().int().positive(),
  inherit: z.boolean(),
}).refine(r => r.first <= r.last, '起始章不能晚于结束章');
export const conversionLimit = 100_000;
export interface SourceChapter { index: number; title: string; content: string }
export function scriptText(chapters: SourceChapter[]) {
  return chapters.map(c => `第 ${c.index} 章 ${c.title}\n${c.content.trim()}`).join('\n\n');
}
/** 只在章间切分，保留源章号，超长单章由调用方提示。 */
export function splitVolumes(chapters: SourceChapter[], limit = conversionLimit) {
  const parts: SourceChapter[][] = [];
  let used = 0;
  for (const c of chapters) {
    const size = scriptText([c]).length;
    if (!parts.length || used + 2 + size > limit) {
      parts.push([]);
      used = 0;
    }
    const part = parts[parts.length - 1];
    used += size + (part.length ? 2 : 0);
    part.push(c);
  }
  return parts;
}
