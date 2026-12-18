import type { Message } from '@shared/message';
import type { Work } from '@shared/work';
import type { AssembleTail } from '@shared/engine/prompt/context-plan';
import { calcOutputBudget, nextChapterIndex } from '@shared/hooks/generation-flow';
import { collectWithDefense } from '../../llm/defense';
import { loadAssembleAssets } from '../assets';
import { buildMacroEnv, scanAndAssemble, type PendingVars } from '../assemble';
import { finalizeChapter } from '../finalize';
import { progressOf, type ChainState, type RunOpts } from '../chainState';

// 回到较早章节时不能用当前最新章的人物状态、摘要或未来伏笔覆盖当时情节。
function historicalView(work: Work, index: number): Work {
  const settings = { ...work.settings };
  delete settings.characterState;
  delete settings.rollingSummary;
  delete settings.summaryUpTo;
  settings.foreshadows = settings.foreshadows?.filter(f => f.plantedAt <= index);
  return { ...work, settings };
}

/** 一次「组装 → LLM → finalize 入库」的完整单轮（client run 的 server 等价物） */
export async function runOnce(
  st: ChainState,
  ctxMessages: Message[],
  directive: string,
  opts: RunOpts,
): Promise<Message | null> {
  const { prefs } = st;
  const work = opts.swipeTarget && st.messages.at(-1)?.id !== opts.swipeTarget.id
    ? historicalView(st.work, opts.swipeTarget.chapter?.index ?? 0)
    : st.work;
  st.onProgress(progressOf(st, 'assembling')); // 组装开始
  // P2.2 绑定三态：按本章章号过滤增量绑定素材（写第 C 章只带 fromChapter≤C 的生效素材）
  const chapterNumber = opts.swipeTarget?.chapter?.index ?? nextChapterIndex(ctxMessages);
  const assets = await loadAssembleAssets(work, chapterNumber);
  const pending: PendingVars = { work: new Map(), global: new Map() };
  const env = buildMacroEnv(work, assets.cards[0]?.data.name ?? undefined, pending, st.globals);
  const tail: AssembleTail = {
    kind: 'directive',
    text: opts.promptDirective ?? directive,
    ...(opts.continuation ? { continuation: true } : {}),
    ...(opts.expandChapter ? { expandChapter: true } : {}),
    ...(opts.segment ? { segment: opts.segment } : {}),
    ...(opts.continueRemaining !== undefined ? { continueRemaining: opts.continueRemaining } : {}),
  };
  const fitted = await scanAndAssemble(work, ctxMessages, tail, assets, env, prefs, chapterNumber, opts.expandChapter ? Math.max(work.settings.targetChapterWords ?? 3000, (opts.swipeTarget?.content.length ?? 0) + 1500) : undefined, !opts.swipeTarget);
  if (prefs.semanticReview && !st.reviewContext) {
    st.reviewContext = JSON.stringify(fitted.messages.map(m => m.content));
  }
  const thinkingOn = prefs.thinking !== false;
  const targetWords = work.settings.targetChapterWords ?? 3000;
  const effMaxTokens =
    opts.effMaxTokensOverride ?? calcOutputBudget(targetWords, thinkingOn, opts.maxTokensScale ?? 1);
  st.onProgress(progressOf(st, opts.continuation ? 'continuing' : 'generating'));
  const startedAt = Date.now();
  const r = await collectWithDefense({
    source: prefs.source,
    model: prefs.model ?? '',
    messages: fitted.messages,
    // 采样参数映射与 client buildGenerateBody 同构（thinking 仅 true 时下发）
    params: {
      ...(prefs.temperature !== undefined ? { temperature: prefs.temperature } : {}),
      ...(prefs.frequencyPenalty !== undefined ? { frequency_penalty: prefs.frequencyPenalty } : {}),
      ...(prefs.presencePenalty !== undefined ? { presence_penalty: prefs.presencePenalty } : {}),
      ...(prefs.repetitionPenalty !== undefined ? { repetition_penalty: prefs.repetitionPenalty } : {}),
      ...(!opts.thinkingOff && thinkingOn ? { thinking: true } : {}),
    },
    maxTokens: effMaxTokens,
    tokenCeiling: prefs.maxTokens,
    // 流式进度：生成过程中即上报「当前章累计正文」（节流落盘），界面可见字数增长——
    // 此前正文整段聚合后才随 saving 一次性出现，生成期间界面只能显示空白或上一章残留
    onText: (textSoFar) =>
      st.onProgress(progressOf(st, opts.continuation ? 'continuing' : 'generating', (opts.initialBuffer ?? '') + textSoFar)),
  });
  st.finish = r.finish;
  st.lastError = r.text.trim() ? '' : r.lastErr;
  if (!r.text.trim()) return null;
  if (opts.initialBuffer && r.text.trim() === opts.initialBuffer.trim()) {
    st.lastError = '上游只返回原文，未追加任何内容';
    return null;
  }
  const msg = await finalizeChapter({
    work,
    messages: ctxMessages,
    directive,
    swipeTarget: opts.swipeTarget ?? null,
    assets,
    env,
    prefs,
    promptTokens: fitted.promptTokens,
    activatedIds: fitted.activatedIds,
    startedAt,
    pending,
    buffer: (opts.initialBuffer ?? '') + r.text,
    initialBuffer: opts.initialBuffer,
    thinking: r.thinking,
    ...(opts.persistMessageId ? { messageId: opts.persistMessageId } : {}),
    ...(opts.keepTitle ? { keepTitle: opts.keepTitle } : {}),
  });
  st.chapterText = msg.content;
  return msg;
}
