import {DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import {dialogue} from '@shared/manuscript/policy';
import {streamMemory,writingBudget} from '../llm/budget';
import {memoryRequest} from './steps/knowledge';
import { fingerprints, memoryView, nextHistory } from './steps/history';
import { readAll } from '../../storage/jsonl';
import { messagesFile } from '../../routes/works/messages';
import { chapterRange } from '@shared/hooks/chapter-length';
/**
 * server 端完成收尾（M2 Task 3.2；client generation-pipeline.finalizeGeneration 移植）：
 * postprocessMessage（正则/标题/状态块/闲聊剥离全参）→ parseNewAssets 剥离 →
 * buildChapterMessage / appendSwipe（@shared 纯函数）→ 入库直调 upsertMessageInternal
 * （routes/works/messages.ts 锁内逻辑，与 HTTP 通道同一事实源）→ 变量回写（server 直写）→
 * 润色 pass 与 truncatedSwipeId 收尾标记（client generateChapter 同段落移植）。
 * 另含：变量回写 persistVariablesServer、全局变量快照 readGlobalsSnapshot（Task 3.1 挂账缝）、
 * 记忆抽取 extractAndStoreMemoryServer（每 N 章一次，server 同步执行）。
 *
 * 与 client 版差异只在 IO 缝（D5 语义逐点对齐）：buffer/thinking 由调用方传入
 * （server 无 generation store）；入库走 upsertMessageInternal 而非 apiFetch；
 * 变量/记忆落库走文件直写（不动 revision——与 persistRollingSummary 同例，
 * 生成通道自动写不抢占用户会话的乐观锁）。
 */

import { bodyLength, polishCandidate } from '@shared/hooks/novel-review';
import {MAX_SWIPES} from '@shared/hooks/generation-flow/message-versions';
import type { Message } from '@shared/message';
import type { Work } from '@shared/work';
import type { MacroEnv } from '@shared/engine/types';
import {
  META_ONLY_PLACEHOLDER,
  extractThinking,
  mergeThinking,
  postprocessMessage,
} from '@shared/engine/prompt/postprocess';
import { parseNewAssets } from '@shared/engine/prompt/novel/new-assets';
import {mergeForeshadows} from '@shared/engine/prompt/novel/memory-extract';
import {
  GenerationFlowError,
  appendSwipe,
  buildChapterMessage,
  looksTruncated,
  hitOutputLimit,
  nextChapterIndex,
} from '@shared/hooks/generation-flow';

import { runGenerate } from '../llm';
import { withWorkLock } from '../../middleware/writer';
import { readJson, writeJsonAtomic } from '../../storage/store';
import { HttpError } from '../../middleware/validate';
import { upsertMessageInternal } from '../../routes/works/messages';
import { workFile } from '../../routes/works/works';
import { persistVariablesServer } from './variables';

import type { AssembleAssets } from './assets';
import { invalidReasonOf, progressOf, type ChainState } from './chainState';
import type { NovelGenPrefs, PendingVars } from './assemble';

// 变量读取/回写已拆到 variables.ts；这里重导出保持本模块导出面不变（orchestrate 等按原路径引用）
export { readGlobalsSnapshot, persistVariablesServer } from './variables';

// ---------- 完成收尾（client finalizeGeneration 移植） ----------

export interface FinalizeChapterInput {
  work: Work;
  /** 本轮上下文（决定 chapterIndex 与 nextChapterIndex） */
  messages: Message[];
  directive: string;
  /** swipe/append/expand：候选 append 进该消息（同 id 幂等覆盖）；null=新章 */
  swipeTarget: Message | null;
  assets: AssembleAssets;
  env: MacroEnv;
  prefs: NovelGenPrefs;
  promptTokens: number;
  activatedIds: string[];
  startedAt: number;
  pending: PendingVars;
  /** 本轮聚合全文（server 无 store：调用方传入 initialBuffer 种子 + LLM 产出） */
  buffer: string;
  initialBuffer?: string;
  /** 流式思考聚合（D4 thinking 帧；与正文内嵌 <think> 兜底合并） */
  thinking?: string;
  /** 无效输出重试覆盖语义：重跑携带首次消息 id，落库行按 messageId 幂等覆盖 */
  messageId?: string;
  /** title 兜底（续写轮沿用原章标题——防续写指令首句污染 title） */
  keepTitle?: string;
}

/** 完成收尾（§5.1⑥ / §9.2）：后处理 → 构造消息 → 幂等入库 → 变量回写。返回构造的消息
 *  （metaOnly=整轮只有思考/元信息时不入库，消息仍返回交由上层自动重试——client 同语义）。 */
export async function finalizeChapter(input: FinalizeChapterInput): Promise<Message> {
  const { work, directive, swipeTarget, assets, env, prefs, startedAt, pending } = input;
  const raw = input.buffer;
  const chapterIndex = nextChapterIndex(input.messages);
  // 思考流合并：调用方传入的流式 thinking 优先，内嵌 <think> 标签兜底
  const { thinking: taggedThinking } = extractThinking(raw);
  const thinking = mergeThinking(input.thinking ?? '', taggedThinking);
  const pp = postprocessMessage(raw, {
    directive: directive || undefined,
    chapterIndex: chapterIndex - 1,
    ...(input.keepTitle ? { fallbackTitle: input.keepTitle } : {}),
    regexScripts: assets.regexScripts,
    macroEnv: env,
    speakerName: '小说家',
    stripChatter: true, // novel 入库轨闲聊前导剥离（对 System 寒暄等）
  });
  const generationMs = Date.now() - startedAt;
  // P2.2 待绑定检测：剥离 <new_assets> 块（不进正文），清单进 extra.newAssets 供前端确认绑定
  const { content: cleanContent, detected } = parseNewAssets(pp.content);
  const extra = {
    model: prefs.model || undefined,
    tokenCount: input.promptTokens,
    generationMs,
    ...(thinking ? { rawThinking: thinking } : {}),
    ...(detected.length > 0 ? { newAssets: detected } : {}),
  };
  // 净化后一无所有 = 整轮输出只有思考/元信息：落占位提示（上层 invalidReasonOf 据此自动重试）
  const bodyContent = cleanContent.trim() ? cleanContent : META_ONLY_PLACEHOLDER;
  const message = swipeTarget
    ? appendSwipe(swipeTarget, bodyContent, extra)
    : buildChapterMessage({
        content: bodyContent,
        title: pp.title,
        chapterIndex,
        directive: directive || undefined,
        promptTokens: input.promptTokens,
        generationMs,
        statusSnapshot: pp.statusSnapshot,
        activatedEntries: input.activatedIds,
        rawThinking: thinking ?? undefined,
        newAssets: detected.length > 0 ? detected : undefined,
        ...(input.messageId ? { id: input.messageId } : {}),
      });
  if (input.initialBuffer && cleanContent.trim() === input.initialBuffer.trim()) {
    throw new Error('本次续写没有新增正文，已保留原稿');
  }
  const metaOnly = invalidReasonOf(message) !== null; // 整轮输出只有思考/元信息：不入库，交由上层自动重试
  if (!metaOnly) {
    // 每一段先以待核稿落盘。取消、超时或进程退出后不得沿用为完章。
    message.swipes[message.swipeId]!.review = {
      status:'pending', target:work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS, issues:['生成或校验尚未完成'],
    };
    try {
      await upsertMessageInternal(work.id, message);
    } catch (err) {
      // 执行中删书（D6）：404 以 WORK_MISSING 区分（runner 落 failed「作品已删除」）；
      // 其余入库失败照 client 语义包装（正文已生成，但入库失败：…）
      if (err instanceof HttpError && err.status === 404) {
        throw new GenerationFlowError({ code: 'WORK_MISSING', message: '作品已删除：正文已生成但无法入库' });
      }
      throw new GenerationFlowError({
        code: 'unknown',
        message: `正文已生成，但入库失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
    await persistVariablesServer(work, pending);
  }
  return message;
}

// ---------- 润色 pass 与收尾标记（client generateChapter 同段落移植） ----------

/** 润色系统提示词（client useGenerate.ts:490-493 逐字一致） */
const POLISH_SYSTEM =
  '你是资深小说编辑。对下面的章节全文做语言润色：保持全部情节、对话与事实，字数变化不超过 10%；' +
  '提升语言质感、消除重复与平庸表达；不改变人称与叙事结构。只输出润色后的正文本身，禁止任何解释或元信息。';

/**
 * 润色 pass（P2-2）：polishModel 非空且产出有效才润色（meta/崩溃稿润色无意义，白烧调用）；
 * 润色只追加待核候选，保留当前稿及其审核结果。
 */
export async function polishChapter(st: ChainState, msg: Message | null): Promise<Message | null> {
  const polishModel = st.prefs.polishModel;
  if (!msg || !polishModel || msg.swipes.length>=MAX_SWIPES || invalidReasonOf(msg) !== null) return msg;
  try {
    st.onProgress(progressOf(st, 'polishing'));
    let text = '';
    for await (const ev of runGenerate({
      source: st.prefs.source,
      model: polishModel,
      stream: false,
      params: { temperature: 0.6, ...(streamMemory({...st.prefs,model:polishModel})
        ? {max_tokens:writingBudget({...st.prefs,model:polishModel},4096)} : {}) },
      messages: [
        { role: 'system', content: POLISH_SYSTEM },
        { role: 'user', content: [dialogue(st.work.settings.writingPolicy,msg.chapter?.index??0),msg.content].filter(Boolean).join('\n') },
      ],
    })) {
      if (ev.kind === 'text') {
        if (hitOutputLimit(ev.finish)) return msg;
        text += ev.text;
      }
      if (ev.kind === 'error') return msg;
    }
    const next = polishCandidate(msg, text);
    await upsertMessageInternal(st.workId, next, msg);
    return next;
  } catch {
    return msg; // 润色失败保留原稿（静默——正文本身已可用）
  }
}

/** 最后防线标记（client :518-529/:591-604 同构）：仅对有效产出标记，且在润色之后——
 *  标记跟随最终版本；swipe 场景 mark=末位候选（占位崩溃稿误标会指向崩溃候选） */
export async function markTruncatedSwipe(st: ChainState, msg: Message | null, mark: number): Promise<Message | null> {
  if (!msg || invalidReasonOf(msg) !== null) return msg;
  const tw = st.work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS;
  if (bodyLength(msg.content) >= chapterRange(tw).min && !looksTruncated(st.finish, msg.content, tw)) return msg;
  const next: Message = { ...msg, extra: { ...msg.extra, truncatedSwipeId: mark } };
  try {
    await upsertMessageInternal(st.workId, next);
  } catch {
    /* 标记落库失败不阻塞返回 */
  }
  return next;
}

/** 默认每三章抽取，作者可选择逐章抽取。 */
export const MEMORY_EXTRACT_EVERY = 3;

/** 按上次有效快照补读，提交前复核版本及作者修正。 */
export async function extractAndStoreMemoryServer(
  workId: string, chapterText: string, chapterNumber: number, prefs: NovelGenPrefs,
): Promise<void> {
  const history = await readAll<Message>(messagesFile(workId));
  const fingerprint = fingerprints(history).get(chapterNumber);
  // 同一章号有多条消息（导入 / 异常）时，指纹取的是最后一条，正文也按最后一条比对——
  // 按第一条比对永远对不上，抽取会被静默跳过（严格模式下连续两次就停链）
  let latest: Message | undefined;
  for (const m of history) if (m.chapter?.index === chapterNumber) latest = m;
  if (!fingerprint || latest?.content !== chapterText) return;
  const source = await readJson<Work>(workFile(workId));
  if (!source) return;
  const view=memoryView(source,history);
  const previousState=view.settings.characterState;
  const after=view.memoryHistory?.at(-1)?.chapter ?? -1;
  const request=memoryRequest(source,history,chapterNumber,after);
  const excerpts=request.body;
  if(!excerpts) return;
  let text = '';
  for await (const ev of runGenerate({
    source: prefs.source,
    model: prefs.model ?? '',
    stream: streamMemory(prefs),
    params: { max_tokens: writingBudget(prefs,request.limit), temperature: 0.2 },
    messages: [
      { role: 'system', content: request.system },
      { role: 'user', content: `请保留未发生变化的旧状态，并根据本章更新。\n【原人物状态】${previousState ?? ''}\n【截至第${chapterNumber}章的待抽取正文，按章号依次更新】\n${excerpts}` },
    ],
  })) {
    if (ev.kind === 'text') {
      if (hitOutputLimit(ev.finish)) return;
      text += ev.text;
    }
    if (ev.kind === 'error') return;
  }
  const parsed = request.parse(text);
  if (!parsed) return;
  await withWorkLock(workId, async () => {
    const current = await readJson<Work>(workFile(workId));
    if (!current) return;
    const latest = await readAll<Message>(messagesFile(workId));
    if (fingerprints(latest).get(chapterNumber) !== fingerprint) return;
    if (current.settings.writingPolicy?.graphExtract!==source.settings.writingPolicy?.graphExtract ||
      current.settings.memoryEveryChapter !== source.settings.memoryEveryChapter ||
      current.settings.characterState !== source.settings.characterState ||
      JSON.stringify(current.settings.foreshadows)!==JSON.stringify(source.settings.foreshadows)) return;
    const base = memoryView(current,latest);
    const foreshadows = mergeForeshadows(base.settings.foreshadows, chapterNumber, parsed.foreshadows);
    const characterState = parsed.characterState || previousState || '';
    const memoryHistory = nextHistory(current,latest,{
      chapter:chapterNumber, fingerprint, candidates:parsed.candidates, characterState, foreshadows, event:parsed.event || '',
    });
    const settings = { ...base.settings, characterState, foreshadows };
    await writeJsonAtomic(workFile(workId), { ...current, revision:current.revision+1, settings, memoryHistory });
  });
}
