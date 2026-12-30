import { WRITING_MODEL } from '@shared/llm/source';

export function flashWriter(prefs:{source:string;model?:string}): boolean {
  return prefs.source==='claude' && prefs.model===WRITING_MODEL;
}

/** 自适应思考模型抽取长篇记忆可能超过空闲超时。 */
export function streamMemory(prefs: {source:string; model?:string}): boolean {
  return flashWriter(prefs) || (prefs.source === 'claude' && prefs.model === 'MiniMax-M4');
}

/** 分段短请求保留思考空间，避免给每个短段都分配整章容量。 */
export function draftBudget(
  prefs: { source:string; model?:string; maxTokens?:number; thinking?:boolean },
  requested:number, words?:number,
):number {
  if (flashWriter(prefs) && words && !prefs.thinking) {
    return Math.min(prefs.maxTokens??64000,Math.max(requested,Math.ceil(words*1.1)+1200));
  }
  return writingBudget(prefs,requested);
}

/** 自适应思考会占用输出预算。作者设置的上限优先。 */
export function writingBudget(
  prefs: { source: string; model?: string; maxTokens?: number },
  requested: number,
): number {
  if (!streamMemory(prefs)) return requested;
  return Math.min(prefs.maxTokens ?? 64000, Math.max(8192, requested));
}
