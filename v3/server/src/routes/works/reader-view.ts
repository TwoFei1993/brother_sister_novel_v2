/**
 * 读者可见的作品视图（P3.1 权限分级的读侧收口）
 *
 * 上架判定：stats.publishedChapterCount > 0（书架过滤与作品详情同一口径；
 * 旧 stats 无该字段视为未上架）。未上架作品对读者一律 404——不区分「不存在」与「未上架」。
 *
 * 读者视图是白名单：只保留阅读页实际用到的字段——
 *   - features/mobile/read/ReadShelf.tsx + ShelfCover.tsx：id/title/mode/genre/updatedAt/stats/shelfTag
 *   - features/mobile/read/Reader.tsx（听书 PlayerBook）：title/voiceMap
 * 其余（settings、memoryHistory、绑定素材、预设、增量绑定等）都是作者私有，不返回。
 * 新增读者页面要用到新字段时，必须在这里显式登记；不登记 = 默认不外泄。
 */
import type { Work, WorkMode, WorkStats } from '@shared/work';

/** 读者可见的统计：只有已上架章数。总消息数 / 总章数 / 总字数把草稿也算在内，等于透露未上架的写作量 */
export interface ReaderStats {
  publishedChapterCount: number;
}

export interface ReaderWork {
  id: string;
  title: string;
  mode: WorkMode;
  genre: string;
  updatedAt: number;
  stats: ReaderStats;
  shelfTag?: string;
  /** 角色名 → TTS 声音（听书分声用） */
  voiceMap: Record<string, string>;
}

/** 是否上架：有任一已上架章节 */
export function isPublished(work: Pick<Work, 'stats'>): boolean {
  return (work.stats?.publishedChapterCount ?? 0) > 0;
}

/** 统计的读者视图：白名单，只留已上架章数（书架角标与详情共用） */
export function readerStatsOf(stats: WorkStats | undefined): ReaderStats {
  return { publishedChapterCount: stats?.publishedChapterCount ?? 0 };
}

/** 读者视图：按白名单逐字段拷贝（不是「剥掉私有字段」，Work 以后新增的字段默认不外泄） */
export function readerViewOf(work: Work): ReaderWork {
  const { id, title, mode, genre, updatedAt, stats, shelfTag, voiceMap } = work;
  return { id, title, mode, genre, updatedAt, stats: readerStatsOf(stats), shelfTag, voiceMap };
}
