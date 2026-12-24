/**
 * 创作向导 LLM 协议类型（从 planner-llm.ts 拆出）
 * PlannerProposal：一份可直接开书的策划案；PlannerQuestion：带候选项的反问；
 * ParsedPlannerReply：模型单次回复解析后的形状（reply 气泡 + questions + 可空 proposal）。
 */
import type { ExtractedOutline } from '../../../lib/outline/wizard';

export interface PlannerProposal {
  title: string;
  genre: string;
  extracted: ExtractedOutline;
}

/** 反问条目：问题 + 可点选的候选项（含一个自由填写提示；superpowers 式确认） */
export interface PlannerQuestion {
  q: string;
  options: string[];
}

export interface ParsedPlannerReply {
  reply: string;
  questions: PlannerQuestion[];
  proposal: PlannerProposal | null;
}
