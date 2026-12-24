/**
 * 向导回复解析（从 planner-llm.ts 拆出）
 * parsePlannerReply：剥 <think>/围栏 → 括号平衡扫描逐个 JSON 候选 → tryParseReply 结构化校验；
 * 迭代轮带 baseline 时按「只输出变动部分」协议判合法部分更新并经 mergeProposalUpdate 回填。
 */
import { mergeProposalUpdate, type ExtractedOutline } from '../../../lib/outline/wizard';
import type { ParsedPlannerReply, PlannerProposal, PlannerQuestion } from './types';
import { normalizeOutlineChapters, normalizeOutlineItems, normalizeOutlineVolumes } from './normalize';

/**
 * 从模型原始输出解析。推理模型（MiniMax-M3 等）常见两类污染：
 * 1. <think> 块（内含大括号会干扰朴素正则）——先剥离
 * 2. ```json 围栏——剥离
 * 之后用**括号平衡扫描**逐个候选 {…} 尝试解析（贪婪 [\s\S]* 会被思考中的 { 提前截断）；
 * 全部失败 → null（当纯讨论处理）。
 */
/**
 * 从模型原始输出解析。
 * baseline（迭代轮「只输出变动部分」协议）：传入当前策划案后，outline 只需包含**任一变动字段**
 * （chapters/volumes/items/characters/background…）即视为合法的部分更新——解析后经
 * mergeProposalUpdate 回填合并（占位条目→基准原文；缺失字段→继承基准）；title/genre 缺省
 * 时继承基准。首轮出案（无 baseline）保持原严格校验（characters 非空 + background 必填）。
 */
export function parsePlannerReply(raw: string, baseline?: PlannerProposal | null): ParsedPlannerReply | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/```(?:json)?/gi, '');
  const candidates: string[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth += 1; continue; }
    if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) candidates.push(cleaned.slice(start, i + 1));
    }
  }
  for (const candidate of candidates) {
    const parsed = tryParseReply(candidate, baseline ?? null);
    if (parsed) return parsed;
  }
  return null;
}

/** outline 是否携带至少一个变动字段（部分更新合法性判据——迭代轮协议；与基准等值的字段不算变动） */
function hasAnyOutlineUpdate(o: Partial<ExtractedOutline> | null | undefined, baseline: PlannerProposal | null): boolean {
  if (o === null || typeof o !== 'object') return false;
  const b = baseline?.extracted;
  const changedStr = (v: string | undefined, base: string | undefined): boolean =>
    typeof v === 'string' && v.trim() !== '' && v.trim() !== (base ?? '').trim();
  const changedArr = (v: unknown[] | undefined, base: unknown[] | undefined): boolean =>
    Array.isArray(v) && v.length > 0 && JSON.stringify(v) !== JSON.stringify(base ?? []);
  // chapters：有非占位条目才算变动（全占位 = 全继承）
  const chaptersChanged =
    Array.isArray(o.chapters) &&
    o.chapters.some((c) => !(c?.unchanged === true && !String(c.title ?? '').trim() && !String(c.plot ?? '').trim()));
  return (
    chaptersChanged ||
    changedArr(o.volumes, b?.volumes) ||
    changedArr(o.items, b?.items) ||
    changedArr(o.characters, b?.characters) ||
    changedArr(o.factions, b?.factions) ||
    changedArr(o.abilities, b?.abilities) ||
    changedStr(o.background, b?.background) ||
    changedStr(o.conflict, b?.conflict)
  );
}

/** 单个 JSON 候选的结构化校验 */
function tryParseReply(candidate: string, baseline: PlannerProposal | null): ParsedPlannerReply | null {
  try {
    const j = JSON.parse(candidate) as {
      reply?: unknown;
      questions?: unknown;
      title?: unknown;
      genre?: unknown;
      outline?: unknown;
    };
    const reply = typeof j.reply === 'string' ? j.reply : '';
    const questions: PlannerQuestion[] = Array.isArray(j.questions)
      ? j.questions
          .map((item) => {
            if (typeof item === 'string') return { q: item, options: [] as string[] }; // 旧格式容错
            if (typeof item !== 'object' || item === null) return null;
            const rec = item as { q?: unknown; options?: unknown };
            const q = typeof rec.q === 'string' ? rec.q.trim() : '';
            if (!q) return null;
            const options = Array.isArray(rec.options) ? rec.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '') : [];
            return { q, options };
          })
          .filter((x): x is PlannerQuestion => x !== null)
      : [];
    const o = j.outline as Partial<ExtractedOutline> | null | undefined;
    const validOutline =
      o !== null &&
      typeof o === 'object' &&
      (baseline
        ? hasAnyOutlineUpdate(o, baseline)
        : Array.isArray(o.characters) &&
          o.characters.length > 0 &&
          typeof o.background === 'string');
    if (!validOutline || o === null || typeof o !== 'object') {
      return { reply, questions, proposal: null };
    }
    // 字段归一化（宽容：迭代轮部分更新时缺失字段交给 mergeProposalUpdate 继承基准）
    const normalized: ExtractedOutline = {
      characters: Array.isArray(o.characters)
        ? o.characters.map((c) => ({
            name: String(c?.name ?? ''),
            role: String(c?.role ?? ''),
            traits: Array.isArray(c?.traits) ? c.traits.map(String) : [],
          }))
        : [],
      background: typeof o.background === 'string' ? o.background : '',
      abilities: Array.isArray(o.abilities) ? o.abilities.map(String) : [],
      ability: typeof o.ability === 'string' ? o.ability : undefined,
      factions: Array.isArray(o.factions) ? o.factions.map(String) : [],
      conflict: typeof o.conflict === 'string' ? o.conflict : '',
      chapters: Array.isArray(o.chapters) ? normalizeOutlineChapters(o.chapters) : undefined,
      // 卷规划层（用户反馈：卷大纲与章细纲分开）：缺 index 按数组序补号，与章细纲同层容错
      volumes: o.volumes === undefined ? undefined : normalizeOutlineVolumes(o.volumes),
      // 特殊物品清单（用户需求：物品道具资料卡）：名字非空的条目才收
      items: o.items === undefined ? undefined : normalizeOutlineItems(o.items),
    };
    // 迭代轮：带基准 → 占位回填 + 缺失字段继承（含 title/genre 缺省继承）；首轮出案原样收下
    const mergedExtracted = baseline ? mergeProposalUpdate(baseline.extracted, normalized) : normalized;
    const fallbackTitle = baseline?.title ?? '未命名作品';
    const fallbackGenre = baseline?.genre ?? '未分类';
    const proposal: PlannerProposal = {
      title: typeof j.title === 'string' && j.title.trim() && j.title.trim() !== '未命名作品' ? j.title.trim() : fallbackTitle,
      genre: typeof j.genre === 'string' && j.genre.trim() && j.genre.trim() !== '未分类' ? j.genre.trim() : fallbackGenre,
      extracted: mergedExtracted,
    };
    return { reply, questions, proposal };
  } catch {
    return null;
  }
}
