/**
 * 智能抽取 LLM 兜底（规则优先 + LLM 兜底）：outline/wizard、outline/sheet 的
 * 正则抽取效果不佳时，调 LLM 做「结构化信息抽取」（system 明确不创作不改写），
 * 解析严格 JSON 并健壮容错（剥 ```json 围栏 / 前后杂文 / 截取首个 { 到最后一个 }）。
 * 仅做解析与映射，不触碰解析器本身；解析失败返回 null 并保留 raw 供界面排查。
 *
 * 实现已按原分节拆到 ./outline-llm/ 子目录，本文件只保留原导出接口（纯转发），
 * 调用方与测试的 import 路径不变：
 * - prompts：抽取提示词构建
 * - json：健壮 JSON 解析与 LLM 抽取调用
 * - heuristics：兜底启发式与 token 估算
 * - mapping：LLM 结果 → 既有结构映射
 */
export { buildCharacterSheetPrompt, buildOutlinePrompt } from './outline-llm/prompts';
export { parseJsonLoose, llmExtract, repairJson } from './outline-llm/json';
export type { LlmExtractResult } from './outline-llm/json';
export { shouldFallbackToLLM, countSuspectEntryHeads, estimateTokenKilo } from './outline-llm/heuristics';
export { sheetEntriesFromLlm, outlineFromLlm } from './outline-llm/mapping';
