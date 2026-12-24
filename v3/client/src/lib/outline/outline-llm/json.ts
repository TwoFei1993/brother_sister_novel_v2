/**
 * LLM 兜底抽取 · 健壮 JSON 解析与抽取调用（从 lib/outline/llm.ts 拆出）
 * parseJsonLoose：剥围栏 / 截取首个 { 到最后一个 } / 字符串内裸控制字符转义后重试；
 * llmExtract：POST /api/llm/generate 非流式抽取；repairJson：坏 JSON 回传 LLM 只修格式重试一次。
 */
import type { LlmPrefs } from '../../../stores/settings';
import { apiFetch } from '../../../api/client';

/**
 * 容错解析 LLM 返回中的 JSON 对象：剥完整代码围栏 → 截取首个 { 到最后一个 }
 * （容忍前后杂文）→ JSON.parse；任何一步失败返回 null（raw 由调用方保留展示）。
 */
/**
 * 修复 LLM 输出 JSON 的常见致命伤：字符串值内部的裸控制字符（换行/回车/制表）——
 * pretty-print 换行落在长字符串内部时 JSON.parse 必抛「Bad control character」
 * （用户 docx 实测：36 章 plot 长值被模型换行，直接解析与 LLM 修复重试双双失败）。
 * 实现：字符级扫描，跟踪是否在字符串内，字符串内的裸控制字符转义为 \n 等合法形式。
 */
function escapeControlCharsInJson(text: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') {
        out += ch + (text[i + 1] ?? '');
        i += 1;
        continue;
      }
      if (ch === '"') inStr = false;
      const code = ch.charCodeAt(0);
      if (code === 0x0a) out += '\\n';
      else if (code === 0x0d) out += '\\r';
      else if (code === 0x09) out += '\\t';
      else out += ch;
      continue;
    }
    if (ch === '"') inStr = true;
    out += ch;
  }
  return out;
}

export function parseJsonLoose<T = unknown>(raw: string): T | null {
  let t = raw.trim();
  if (!t) return null;
  const fenced = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?\s*```\s*$/.exec(t);
  if (fenced?.[1]) t = fenced[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  const slice = t.slice(start, end + 1);
  try {
    return JSON.parse(slice) as T;
  } catch {
    // 二次尝试：字符串内裸控制字符转义后重解析（Word 实测反馈③根因修复）
    try {
      return JSON.parse(escapeControlCharsInJson(slice)) as T;
    } catch {
      return null;
    }
  }
}

/** LLM 非流式抽取：POST /api/llm/generate（与 chat 长度档无关，固定低温度） */
export interface LlmExtractResult<T> {
  parsed: T | null;
  raw: string;
}

/** 调 LLM 做结构化抽取：空文档直接拒绝（不发请求）；解析失败 parsed=null 并保留 raw */
export async function llmExtract<T = unknown>(
  text: string,
  prompt: { system: string; user: string },
  prefs: LlmPrefs,
  opts?: { temperature?: number },
): Promise<LlmExtractResult<T>> {
  const trimmed = text.trim();
  if (!trimmed) return { parsed: null, raw: '' };
  const out = (await apiFetch<{ text?: string }>('/api/llm/generate', {
    method: 'POST',
    body: JSON.stringify({
      source: prefs.source,
      model: prefs.model || undefined,
      stream: false,
      params: { max_tokens: 4000, temperature: opts?.temperature ?? 0.2 },
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    }),
  }));
  const raw = out.text ?? '';
  return { parsed: parseJsonLoose<T>(raw), raw };
}

/**
 * 坏 JSON 自动修复重试（Word 导入实测反馈③）：解析失败时把损坏 JSON 原文回传 LLM，
 * 只修格式（缺失括号/引号/逗号、截断、围栏残留）不改内容，temperature 0 保证确定性。
 * 仅重试一次；修复后仍解析不出返回 null（调用方显示错误 + raw 折叠）。
 */
export async function repairJson<T = unknown>(raw: string, prefs: LlmPrefs): Promise<T | null> {
  const bad = raw.trim();
  if (!bad) return null;
  const prompt = {
    system:
      '你是 JSON 修复助手。把用户给出的损坏 JSON 修复为合法 JSON：' +
      '只修复格式问题（缺失或多余的括号/引号/逗号、非法转义、截断的字符串、代码围栏残留），' +
      '严禁增删改任何键名与键值内容。只输出修复后的 JSON，不要任何解释。',
    user: `以下是格式损坏的 JSON（JSON.parse 失败），请修复为合法 JSON，不要改动内容：\n\n${bad}`,
  };
  const out = await llmExtract<T>(bad, prompt, prefs, { temperature: 0 });
  return out.parsed;
}
