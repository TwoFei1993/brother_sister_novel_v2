/**
 * 聊天式创作向导的 LLM 协议层（纯函数，可测）
 *
 * 协议：模型每次回复输出严格 JSON
 *   { "reply": "给用户的话", "questions": ["反问"], "title": "书名",
 *     "genre": "题材", "outline": ExtractedOutline 形状 }
 * - reply/questions 渲染为聊天气泡；outline 非空 → 更新策划案卡片
 * - 解析失败（纯闲聊/格式坏）→ 仅作为讨论文本显示，策划案保持不变
 * 导入复用向导既有编排：importAllAssets（建卡+世界书）→ createWork（携带 ids 与章节大纲）
 *
 * 实现已按职责拆到 ./planner-llm/ 子目录，本文件保留 proposalToChapterSettings 并转发其余导出，
 * 调用方与测试的 import 路径不变：
 * - types：协议类型
 * - normalize：chapters / volumes / items 条目归一化
 * - parse-reply：回复解析（括号平衡扫描 + 结构化校验 + 迭代轮合并）
 * - messages：系统提示词与对话消息组装
 */
import type { VolumeOutlineItem } from '@shared/work';
import { toChapterOutlineItems } from '../../lib/outline/chapters';
import type { PlannerProposal } from './planner-llm/types';
import { normalizeOutlineChapters, normalizeOutlineVolumes } from './planner-llm/normalize';

/** 策划案 → 作品 settings（章细纲三字段裁剪 + 分卷规划独立层）与目标章数（空大纲兜底 1——校验要求 positive） */
export function proposalToChapterSettings(proposal: PlannerProposal): {
  chapterOutlines: Array<{ index: number; title: string; plot: string }>;
  volumeOutlines: VolumeOutlineItem[];
  desiredChapterCount: number;
} {
  const chapters = normalizeOutlineChapters(proposal.extracted.chapters ?? []);
  const volumes = normalizeOutlineVolumes(proposal.extracted.volumes);
  return {
    chapterOutlines: toChapterOutlineItems(chapters),
    volumeOutlines: volumes,
    desiredChapterCount: Math.max(chapters.reduce((mx, c) => Math.max(mx, c.index), 0), 1),
  };
}

export type { PlannerProposal, PlannerQuestion, ParsedPlannerReply } from './planner-llm/types';
export { normalizeOutlineChapters, normalizeOutlineVolumes, normalizeOutlineItems } from './planner-llm/normalize';
export { parsePlannerReply } from './planner-llm/parse-reply';
export { PLANNER_SYSTEM, plannerMessages } from './planner-llm/messages';
