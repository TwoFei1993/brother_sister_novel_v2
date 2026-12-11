/**
 * 审片意见（2026-12-11 审片页，lemo-animi 审片机制对照）：钉在成片时间轴上的修复清单。
 *
 * 存储：project.json 的 reviewNotes 数组（形态先例 riskReplacements 的 status；
 * readJson 不跑 zod——旧数据缺字段，读写两侧须 ?? [] 防御）。
 * 增删改走 server 专用路由（duanju/review.ts），PATCH 白名单不含（客户端只读数组）。
 */
import { z } from 'zod';

export const ReviewNoteSchema = z.strictObject({
  id: z.string().min(1),
  /** 评审对象类型：episode=整集成片（episode.mergedVideo）/ shot=单镜成品（shot.finalVideo） */
  targetType: z.enum(['episode', 'shot']),
  /** episode=episodes.id；shot=shots.id */
  targetId: z.string().min(1),
  /** 意见锚点：播放器 currentTime 秒（可靠事实源，seek 回跳用它） */
  timeSec: z.number().nonnegative(),
  /** 展示用帧号 = round(timeSec × 24)（前端约定 fps=24，仅展示，非事实源） */
  frameNo: z.number().int().nonnegative(),
  /** 意见内容：这一帧有什么问题、要改成什么 */
  text: z.string().min(1).max(2000),
  /** open=待修复；fixed=已修复（出下一版后人工点掉） */
  status: z.enum(['open', 'fixed']),
  createdAt: z.number().int().positive(),
  updatedAt: z.number().int().positive(),
});
export type ReviewNote = z.infer<typeof ReviewNoteSchema>;
