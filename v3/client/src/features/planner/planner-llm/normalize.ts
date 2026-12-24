/**
 * 大纲条目归一化（从 planner-llm.ts 拆出）
 * LLM 输出的 chapters / volumes / items 条目容错：缺 index 按数组序补号、字段字符串化、
 * 空条目剔除；保证所有消费方拿到的 index 为正整数。
 */
import type { VolumeOutlineItem } from '@shared/work';

/**
 * 章节大纲归一化（缺 index 修复）：LLM 输出的 chapters 条目可能缺 index（卷规划条目、
 * 截断尾条、忘记编号）——undefined 进 Math.max 得 NaN，JSON.stringify(NaN) 序列化为 null，
 * 被 settings 校验（desiredChapterCount/chapterOutlines.index 均为正整数）以
 * 「Expected number, received null」拒之门外。统一在此补序号兜底 + 字段字符串化，
 * 所有消费方（向导一键开书 / 书内应用资料）拿到的 index 保证为正整数。
 * 迭代轮「只输出变动部分」协议：unchanged:true 且无 title/plot 的占位条目保留标记，
 * 由 mergeProposalUpdate 回填或丢弃（有实质内容的条目即使带 unchanged 也视为完整输出）。
 */
export function normalizeOutlineChapters(
  chapters: ReadonlyArray<{ index?: unknown; title?: unknown; plot?: unknown; unchanged?: unknown; deleted?: unknown }>,
): Array<{ index: number; title: string; plot: string; unchanged?: boolean; deleted?: boolean }> {
  return chapters.map((c, i) => {
    const raw = Number(c.index);
    const title = String(c.title ?? '');
    const plot = String(c.plot ?? '');
    const unchanged = c.unchanged === true && title.trim() === '' && plot.trim() === '';
    const deleted = c.deleted === true && title.trim() === '' && plot.trim() === '' && !unchanged;
    return {
      index: Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : i + 1,
      title,
      plot,
      ...(unchanged ? { unchanged: true } : {}),
      ...(deleted ? { deleted: true } : {}),
    };
  });
}

/** 卷规划归一化（与 normalizeOutlineChapters 同思路）：缺 index 按数组序补正整数、字段字符串化、
 *  startChapter 非正数丢弃；title 与 summary 全空的条目剔除 */
export function normalizeOutlineVolumes(
  volumes: ReadonlyArray<{ index?: unknown; title?: unknown; summary?: unknown; startChapter?: unknown; chapterCount?: unknown }> | undefined,
): VolumeOutlineItem[] {
  if (!Array.isArray(volumes)) return [];
  return volumes
    .map((v, i) => {
      const raw = Number(v.index);
      const sc = Number(v.startChapter);
      const cc = Number(v.chapterCount);
      return {
        index: Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : i + 1,
        title: String(v.title ?? '').trim(),
        summary: String(v.summary ?? '').trim(),
        ...(Number.isFinite(sc) && sc > 0 ? { startChapter: Math.floor(sc) } : {}),
        ...(Number.isFinite(cc) && cc > 0 ? { chapterCount: Math.floor(cc) } : {}),
      };
    })
    .filter((v) => v.title !== '' || v.summary !== '');
}

/** 特殊物品清单归一化：name/summary/owner 字符串化 + 去空白名条目（物品资料卡的数据源；owner 缺省「无」——用户要求所有物品必须有主人） */
export function normalizeOutlineItems(
  items: ReadonlyArray<{ name?: unknown; summary?: unknown; owner?: unknown }> | undefined,
): Array<{ name: string; summary: string; owner: string }> {
  if (!Array.isArray(items)) return [];
  return items
    .map((it) => ({
      name: String(it.name ?? '').trim(),
      summary: String(it.summary ?? '').trim(),
      owner: String(it.owner ?? '').trim() || '无',
    }))
    .filter((it) => it.name !== '');
}
