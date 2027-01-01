/**
 * 自动记忆抽取（对比 ST 社区 Qvink/Smart Memory 的自托管轻量版）
 *
 * 每 N 章对「最近一章」跑一次 LLM 结构化抽取，产出两类记忆：
 *  - 人物状态卡：位置/伤势/持有物/关系等动态事实（静态档案的补集——剧情会改变它们）
 *  - 伏笔登记：埋下的钩子（待回收），供上下文提醒与回收自查
 *
 * 存储于 NovelSettings.characterState / foreshadows（随作品数据卷持久化），
 * 组装时随【作品设定】块注入（作者可编辑=最终事实源，AI 抽取只是代笔）。
 */

/** 单条伏笔登记 */
export interface Foreshadow {
  /** 稳定 id（回收标记用；对描述取 hash 简化去重） */
  id: string;
  /** 伏笔描述（一句话） */
  desc: string;
  /** 埋设章号 */
  plantedAt: number;
  dueAt?: number;
  /** 已回收标记（人工在作品设置里勾选） */
  resolved?: boolean;
}

/** 抽取结果（LLM JSON → 强类型） */
export interface MemoryExtract {
  graph?:unknown;
  event?: string;
  characterState: string;
  foreshadows: Array<{ desc: string }>;
}

/** 简易稳定 hash（伏笔去重 id 用，非安全用途） */
export function hashId(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36);
}

export function memorySystem(graphExtract: boolean): string {
  const hints = graphExtract ? '[]' : '[{"desc":"新埋的未回收伏笔"}]';
  return `你是小说连载的连续性编辑。按时间顺序阅读所给章节，严格输出 JSON。
{"characterState":"保留未变化的旧事实并更新每人位置、生死伤势、能力限制、物品得失、关系、已知秘密与未知信息，不超过600字","event":"用章号、故事时间、事件和后果概括本阶段关键转折，150字内","foreshadows":${hints}}
首个字段必须是 characterState，不要简写成 character。只采信正文明确事实。死亡、转交、消耗、受伤等状态必须延续至有明确改变。不要把猜测和未来计划写成既成事实。无新增伏笔给空数组。`;
}
export const MEMORY_EXTRACT_SYSTEM = memorySystem(false);

/** 剥掉推理模型的思考段：里面的示例 JSON、没闭合的花括号都会干扰定位真正的结果 */
function stripThinking(raw: string): string {
  return raw.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
}

/**
 * 文本里每一对配对的花括号围出的片段（字符串内的花括号不计），按右括号出现的先后排列。
 * 嵌套时外层与内层各算一段；前面多出来、没配对的左括号不影响后面的片段。
 */
function braceSpans(text: string): string[] {
  const spans: string[] = [];
  const stack: number[] = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') stack.push(i);
    else if (ch === '}' && stack.length > 0) spans.push(text.slice(stack.pop()!, i + 1));
  }
  return spans;
}

function toExtract(candidate: string): MemoryExtract | null {
  try {
    const j = JSON.parse(candidate) as { graph?:unknown; event?: unknown; characterState?: unknown; character?:unknown; foreshadows?: unknown };
    const alias = !('characterState' in j) && typeof j.character==='string' && /[。！？]/.test(j.character)
      && typeof j.event==='string' && j.event.trim() && Array.isArray(j.foreshadows) && Array.isArray(j.graph)
      && Object.keys(j).every(k=>['character','event','foreshadows','graph'].includes(k));
    const state=alias?j.character:j.characterState;
    if (typeof state !== 'string') return null;
    const foreshadows = Array.isArray(j.foreshadows)
      ? j.foreshadows
          .map((f) => {
            const desc = typeof f === 'object' && f !== null && typeof (f as { desc?: unknown }).desc === 'string' ? ((f as { desc: string }).desc).trim() : '';
            return desc ? { desc } : null;
          })
          .filter((f): f is { desc: string } => f !== null)
      : [];
    return { characterState: state.trim(), foreshadows,
      ...(Array.isArray(j.graph)?{graph:j.graph}:{}),
      ...(typeof j.event === 'string' ? { event:j.event.trim().slice(0,300) } : {}) };
  } catch {
    return null;
  }
}

/** 从 LLM 原始输出解析抽取结果。
 *  先剥思考段，再在剩下的内容里找每一对配对花括号围出的片段，从最后闭合的那个往前试，
 *  取第一个通过的。不能用「第一个 { 到最后一个 }」的贪心匹配：思考段或尾随解释里只要有一个
 *  花括号，整段就解析失败，抽取被静默跳过（严格模式下连续两次就停链）。 */
export function parseMemoryExtract(raw: string): MemoryExtract | null {
  const spans = braceSpans(stripThinking(raw));
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const parsed = toExtract(spans[i]!);
    if (parsed) return parsed;
  }
  return null;
}

/**
 * 合并伏笔登记：新伏笔未回收时按描述去重，回收后允许在其他章节再次埋设，保留已有登记的原 id 与 plantedAt；
 * resolved 的不复活。返回新列表（不含 id 的旧数据兼容：缺 id 自动补）。
 */
export function mergeForeshadows(
  existing: Foreshadow[] | undefined,
  plantedAt: number,
  fresh: Array<{ desc: string }>,
): Foreshadow[] {
  const out:Foreshadow[] = (existing ?? []).map(f=>({...f,id:f.id??hashId(f.desc+f.plantedAt)}));
  for (const f of fresh) {
    if(out.some(e=>e.desc.trim()===f.desc.trim() && (!e.resolved || e.plantedAt===plantedAt))) continue;
    const prefix=hashId(f.desc);
    let id=prefix;
    for(let n=1;out.some(e=>e.id===id);n++) id=prefix+'-'+plantedAt+'-'+n;
    out.push({ id, desc: f.desc, plantedAt });
  }
  return out;
}

/** 供注入上下文的未回收伏笔清单文本（空则空串） */
export function foreshadowReminder(list: Foreshadow[] | undefined): string {
  const open = (list ?? []).filter((f) => !f.resolved);
  if (open.length === 0) return '';
  return (
    '【已埋伏笔登记（未回收）——适合时可自然回收，不要强行集中解释】\n' +
    open.map((f, i) => `${i + 1}. ${f.desc}（第${f.plantedAt}章埋）`).join('\n')
  );
}

/** Foreshadow 输入形状（settings 存储格式） */
export interface ForeshadowInput {
  id: string;
  desc: string;
  plantedAt: number;
  dueAt?: number;
  resolved?: boolean;
}
