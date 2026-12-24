/**
 * LLM 兜底抽取 · LLM 结果 → 既有结构映射（从 lib/outline/llm.ts 拆出）
 * 把 LLM 返回的展板 / 大纲 JSON 映射为规则抽取同款的 CharacterSheetEntry[] 与 ExtractedOutline，
 * 不触碰解析器本身。
 */
import type { CharacterSheetEntry } from '../sheet';
import type { ChapterOutline } from '../chapters';
import type { ExtractedCharacter, ExtractedOutline } from '../wizard';

/** unknown 字段安全取字符串（trim；非字符串为空串） */
function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** personality / 描述文本 → 特质短语（2-24 字，最多 6 条；无法切分时整句截断兜底） */
function splitPhrases(text: string): string[] {
  const parts = text
    .split(/[，,、；;。！？\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 24);
  if (parts.length > 0) return parts.slice(0, 6);
  return text.trim() ? [text.trim().slice(0, 24)] : [];
}

/** LLM 展板 JSON → CharacterSheetEntry[]（缺字段兜底空串，无名条目跳过） */
export function sheetEntriesFromLlm(parsed: unknown): CharacterSheetEntry[] {
  if (typeof parsed !== 'object' || parsed === null) return [];
  const chars = (parsed as { characters?: unknown }).characters;
  if (!Array.isArray(chars)) return [];
  const out: CharacterSheetEntry[] = [];
  for (const item of chars) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const name = asString(rec['name']);
    if (!name) continue;
    const age = rec['age'];
    // 字段别名兼容（用户 docx 实测）：模型可能回 role=身份、personality=性格描述
    const identityRaw = asString(rec['identity']) || asString(rec['role']) || asString(rec['title']);
    const descRaw =
      asString(rec['description']) || asString(rec['personality']) || asString(rec['appearance']);
    out.push({
      name,
      identity: identityRaw,
      group: asString(rec['group']),
      description: descRaw,
      ...(typeof age === 'number' && Number.isFinite(age) ? { age } : {}),
    });
  }
  return out;
}

/** LLM 章节大纲条目上限（与提示词一致：只抽前 50 章） */
const LLM_CHAPTER_MAX = 50;

/** LLM chapters JSON → ChapterOutline[]（index 非正整数或 title 空的条目跳过） */
function chaptersFromLlm(raw: unknown): ChapterOutline[] {
  if (!Array.isArray(raw)) return [];
  const out: ChapterOutline[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const c = item as Record<string, unknown>;
    const index = c['index'];
    const title = asString(c['title']);
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || !title) continue;
    out.push({ index, title, plot: asString(c['plot']) });
    if (out.length >= LLM_CHAPTER_MAX) break;
  }
  return out;
}

/** LLM 大纲 JSON → ExtractedOutline（personality 切特质；factions 整体一条；全空返回 null） */
export function outlineFromLlm(parsed: unknown): ExtractedOutline | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const rec = parsed as Record<string, unknown>;
  const charsRaw = rec['characters'];
  const characters: ExtractedCharacter[] = [];
  if (Array.isArray(charsRaw)) {
    for (const item of charsRaw) {
      if (typeof item !== 'object' || item === null) continue;
      const c = item as Record<string, unknown>;
      const name = asString(c['name']);
      if (!name) continue;
      characters.push({ name, role: asString(c['role']) || name, traits: splitPhrases(asString(c['personality'])) });
    }
  }
  const background = asString(rec['background']);
  const factionsText = asString(rec['factions']);
  const conflict = asString(rec['conflict']);
  const ability = asString(rec['ability']);
  const chapters = chaptersFromLlm(rec['chapters']);
  if (characters.length === 0 && !background && !factionsText && !conflict && !ability && chapters.length === 0) {
    return null;
  }
  return {
    characters: characters.slice(0, 12),
    background,
    abilities: [],
    ...(ability ? { ability } : {}),
    factions: factionsText ? [factionsText] : [],
    conflict,
    ...(chapters.length > 0 ? { chapters } : {}),
  };
}
