import {chapterRange,DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import {flashWriter} from '../llm/budget';
/**
 * server 端单章生成链（M2 Task 3.2；移植源 client useGenerate.ts 的 generateChapter
 * :376-535 与 continueTruncated :297-354，D5 逐点对齐不允许语义漂移）。
 *
 * 链路：runOnce（组装 → 三级防线 LLM → finalizeChapter 幂等入库）→ 段间续写
 * （SEGMENT_WORDS 分段 / 末段收束）/ 截断自动续写（≤MAX_TRUNCATE_ROUNDS 轮，
 * 重放回滚 + 重开检测）/ meta·collapse 后缀重试（后缀常量 shared novel-constants 单一事实源）。
 * 润色 pass 与 truncatedSwipeId 标记见 finalize.ts。
 *
 * 与 client 差异（IO 缝，语义等价）：store buffer → ChainState.chapterText（进度 text 与
 * 拼接基底）；store finishReason → ChainState.finish；persistMessage → upsertMessageInternal；
 * rescueFromStreamBreak 不移植（server 三级防线覆盖浏览器断流场景）。
 */
import { randomUUID } from 'node:crypto';

import { aiVersion, nextAiVersionName, type Message } from '@shared/message';
import { bodyLength } from '@shared/hooks/novel-review';
import { reachedQuotedEnding } from '@shared/continuity/quality/recheck';
import { runOnce } from './steps/runOnce';
export { runOnce };
import { parseChapterTitle } from '@shared/engine/prompt/postprocess';
import { SEGMENT_WORDS } from '@shared/engine/prompt/novel/requirements';
import {
  buildContinueDirective,
  OUTLINE_DIRECTIVE,
  calcOutputBudget,
  isChapterRestart,
  isReplayedContinuation,
  looksTruncated,
  withPartialInHistory,
} from '@shared/hooks/generation-flow';
import { COLLAPSE_RETRY_SUFFIX, MAX_TRUNCATE_ROUNDS, META_RETRY_SUFFIX } from '@shared/hooks/novel-constants';

import { upsertMessageInternal } from '../../routes/works/messages';
import { markTruncatedSwipe } from './finalize';
import { invalidReasonOf, type ChapterOutcome, type ChainState, type RunOpts } from './chainState';

/**
 * 字数收束参数（写满型模型防线，M3.1-Flash 实测无视 max_tokens 上限）：
 * - WORD_GOAL_RATIO：字数达标线（已写 ≥ 目标×0.9 即不再续写——「腰斩」但字数够 = 灌水）
 */
const WORD_GOAL_RATIO = 0.9;


/** 续写轮结果三态处理（continueTruncated 与分段链共用——client 双处重复块的 server 收敛）：
 *  重放 → 回滚为已写内容并停链；重开 → 丢弃旧半章只留新章并停链；正常 → 元数据还原为 prev 续链 */
async function settleContinuation(
  st: ChainState,
  prev: Message,
  next: Message | null,
): Promise<{ msg: Message | null; stop: boolean }> {
  const partial = prev.content;
  // 重放保护：上游把已有内容从头复述（短流×字数兜底误判组合）→ 整体回滚本轮并停止——
  // content 之外 chapter.title/directive 也一并还原（续写轮 finalize 会把指令文本污染进
  // title 的回退路径），同 id 幂等覆盖回写
  if (next && isReplayedContinuation(partial, next.content)) {
    st.interrupted = '续写重复前文，已保留原稿';
    const rolled = { ...prev };
    if (prev.chapter) rolled.chapter = { ...prev.chapter };
    await upsertMessageInternal(st.workId, rolled);
    st.chapterText = rolled.content;
    return { msg: rolled, stop: true };
  }
  // 重开保护：新增段以章标题开头 = 模型无视续写纪律重新开章 → 以新章为准、只保留新章的正文
  //（parseChapterTitle 把新章标题剥进 chapter 元数据；旧 chapter.title 保留为兜底）。
  // 重开前的半章不能丢：留作另一支候选，由作者二选一，并在章节上给出提示——
  // 此前直接丢弃，已落库的几千字原稿从所有候选里消失，用户得不到任何提示
  const added = next && next.content.length > partial.length ? next.content.slice(partial.length) : '';
  if (next && added.trim().length >= 8 && isChapterRestart(added)) {
    const parsed = parseChapterTitle(added.trim(), undefined, prev.chapter?.index ?? 0);
    const cleanTitle = parsed.title && !/^第\d+章$/.test(parsed.title) ? parsed.title : (prev.chapter?.title ?? '');
    const kept = aiVersion(partial, nextAiVersionName(next.swipes.map((v) => v.name)));
    const rolled: Message = {
      ...next,
      content: parsed.content,
      directive: prev.directive,
      swipes: [...next.swipes.map((v, i) => (i === next.swipeId ? { ...v, content: parsed.content } : v)), kept],
      ...(prev.chapter ? { chapter: { ...prev.chapter, title: cleanTitle } } : {}),
    };
    await upsertMessageInternal(st.workId, rolled);
    st.chapterText = rolled.content;
    st.interrupted = '续写时模型重开了新章，已保留新章；重开前的半章留作另一支候选版本';
    return { msg: rolled, stop: true };
  }
  // 正常续写：chapter/directive 还原为 prev（章节身份不变；title 不被续写指令污染——
  // 挂账 f 升级执行：server 是唯一入库方，内存态还原不再有 client 落库兜底，
  // 中间态 title《接着写完这一章…》会经 resultMessageIds 同步直达读者，必须落库还原）
  if (!next) return { msg: next, stop: false };
  const restored: Message = {
    ...next,
    directive: prev.directive,
    ...(prev.chapter ? { chapter: { ...prev.chapter } } : {}),
  };
  await upsertMessageInternal(st.workId, restored);
  return { msg: restored, stop: false };
}

/**
 * 截断自动续写（client continueTruncated 同构）：双判据 looksTruncated（finish 明示 /
 * 无 finish 帧时启发式+字数兜底）；续写轮 grounding（半章进历史）+ continuation 要求块。
 */
export async function continueTruncated(
  st: ChainState,
  ctxMessages: Message[],
  directive: string,
  first: Message | null,
  targetWords: number,
  runOpts: (partial: string, remaining:number) => RunOpts,
): Promise<Message | null> {
  let msg = first;

  for (let rounds = 0; rounds < MAX_TRUNCATE_ROUNDS && msg; rounds += 1) {
    if (st.isCancelled()) break; // 段间取消（client 由 abort 实现，server 读任务文件标志）
    if (!looksTruncated(st.finish, msg.content, targetWords)) break;
    // 字数达标即停（同分段链：写满型模型「腰斩」但字数已够 = 灌水，续写只会更长）
    const written=bodyLength(msg.content);
    if (written >= targetWords * WORD_GOAL_RATIO) break;
    const prev = msg;
    const partial = msg.content;
    // 续写轮按「补完剩余字数后收束」（target − 已有）：防每轮再写满额字数导致章节膨胀
    const remaining = Math.min(chapterRange(targetWords).max-written,Math.max(400, targetWords-written));
    const next = await runOnce(st, withPartialInHistory(ctxMessages, partial), buildContinueDirective(partial), {
      ...runOpts(partial,remaining),
      continuation: true,
      continueRemaining: remaining,
    });
    if (!next) {
      st.interrupted = st.lastError || '续写没有新增内容';
      break;
    }
    const settled = await settleContinuation(st, prev, next);
    msg = settled.msg;
    if (settled.stop) break;
  }
  return msg;
}

/**
 * 单章生成链（client generateChapter :376-535 全语义移植）：
 * 分段链（parts=ceil(tw/SEGMENT_WORDS)）→ meta/collapse 后缀重试 → 段间续写或截断续写 →
 * 润色 → truncatedSwipeId 标记。失败返回 null（调用方停链，已入库保留）。
 */
export async function generateOneChapter(st: ChainState, directive: string): Promise<ChapterOutcome> {
  // 重试复用同一 targetId：入库按 messageId 幂等 upsert，重试结果覆盖首次无效行
  const targetId = randomUUID();
  const tw = st.work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS;
  const strictStandard=tw===4000 && flashWriter(st.prefs) && st.prefs.semanticReview &&
    st.work.settings.writingPolicy?.strict;
  // 思考开关及输出上限只影响分段令牌预算。自由指令仍按原来的条件整章生成。
  const checkpoint=strictStandard&&directive===OUTLINE_DIRECTIVE;
  const single=strictStandard&&!checkpoint&&st.prefs.thinking===false&&(st.prefs.maxTokens??8192)>=8192;
  const firstWords=checkpoint?tw/2:SEGMENT_WORDS;
  const parts = single?1:Math.max(1, Math.ceil(tw / firstWords));
  const thinkingOn = st.prefs.thinking ?? !flashWriter(st.prefs);
  // 段预算 = 段目标字数直算（+600 旧 buffer 移除——「写满预算」型模型下 buffer 就是超写额度）
  const segmentBudget = calcOutputBudget(firstWords, thinkingOn, 1);
  st.interrupted = undefined;
  st.inputChars=0;
  st.elapsed=0;
  st.reviewContext = undefined;
  st.chapterText = ''; // 换章重置（进度 text）
  const seg1 = parts > 1 ? { part: 1, parts, words: firstWords } : undefined;
  // 第 1 段：段级预算（写满即停，后续段自动续写）+ 分段要求块（非末段不收尾）
  let msg = await runOnce(st, st.messages, directive, {
    targetId,
    ...(seg1 ? { segment: seg1, effMaxTokensOverride: segmentBudget } : {}),
  });
  const reason = invalidReasonOf(msg);
  if (msg && reason) {
    // 残章/重复循环：带专用重试后缀再来一次（后缀只进提示词；按首次消息 id 幂等覆盖）。
    // meta 的本质常是「思考吃满输出预算」——重试预算 ×2（思考与正文各翻倍；旧 ×3 会让
    // 「写满预算」型模型把正文也放飞到 3 倍容量，字数失控的第二来源）
    msg = await runOnce(st, st.messages, directive, {
      targetId,
      promptDirective: directive + (reason === 'meta' ? META_RETRY_SUFFIX : COLLAPSE_RETRY_SUFFIX),
      persistMessageId: msg.id,
      maxTokensScale: 2,
      ...(seg1 ? { segment: seg1 } : {}),
    });
  }
  if (parts > 1) {
    // 第 2..parts 段：续写语义（无缝续写要求块 + 半章进历史 grounding），
    // 分段 stop 不等于整章完成；重放/重开检测与元数据还原同 continueTruncated
    for (let part = 2; part <= parts && msg; part += 1) {
      // 段间取消：带上已入库的半章（它是待完成稿），调用方把 id 回给客户端——否则客户端同步视图时
      // 看不到它，只看到「完成 0/1 章」，下次提交又被「第 N 章尚未完成」挡住，不知道草稿从哪来
      if (st.isCancelled()) return { msg, cancelled: true };
      // 首段明确要求不收尾。提前达到字数时转入最后一段，给末段保留收束机会。
      const written=bodyLength(msg.content);
      if(checkpoint && written>=chapterRange(tw).min && !looksTruncated(st.finish,msg.content,tw)){
        const plan=st.work.settings.chapterOutlines?.find(p=>p.index===msg?.chapter?.index);
        if(plan&&reachedQuotedEnding(msg.content,plan.plot))break;
      }
      if (written >= tw * WORD_GOAL_RATIO) part=parts;
      const available = chapterRange(tw).max - written;
      if (available <= 0) break;
      const prev = msg;
      // 续写段预算跟随 remaining（「补多少字给多少容量」），且不走 calcOutputBudget 的
      // floor（2048 对「补 400 字」是 5 倍容量——6890 字生产案例的第三来源），floor 取协议最低 1024
      // 严格两段首段禁止收尾。接近目标时仍给结局留空间，离上限越近，越要预留模型超写余量。
      const ending = checkpoint ? Math.min(600, Math.max(100, Math.floor(available * 0.75))) : 100;
      const remaining = Math.min(available, Math.max(ending, tw - written));
      const words = checkpoint ? remaining : Math.min(remaining, SEGMENT_WORDS);
      const continuationBudget = Math.max(1024, Math.ceil((words + 200) * 0.75));
      const next = await runOnce(st, withPartialInHistory(st.messages, prev.content), buildContinueDirective(prev.content), {
        targetId,
        initialBuffer: prev.content,
        promptDirective: directive,
        persistMessageId: prev.id, // 当前累积行 id（run1 由 finalize 生成 uuid）
        continuation: true,
        segment: { part, parts, words },
        continueRemaining: remaining,
        effMaxTokensOverride: continuationBudget,
        maxTokensScale: 1,
      });
      if (!next) {
        st.interrupted = st.lastError || '续写没有新增内容';
        break;
      }
      const settled = await settleContinuation(st, prev, next);
      msg = settled.msg;
      if (settled.stop) break;
    }
  } else {
    // 截断自动续写（补完结果同 id 幂等覆盖）：预算跟随 remaining，floor 1024（同分段续写）
    const baseId = msg?.id ?? targetId;
    const keepTitle = msg?.chapter?.title;
    msg = await continueTruncated(st, st.messages, directive, msg, tw, (partial,remaining) => ({
      targetId,
      initialBuffer: partial,
      promptDirective: directive,
      persistMessageId: baseId,
      keepTitle,

      effMaxTokensOverride: Math.max(1024, Math.ceil((remaining + 200) * 0.75)),
    }));
  }
  // 超过上限保留原文，交由统一验收处理，不再自动追加收尾。
  msg = await markTruncatedSwipe(st, msg, msg?.swipeId ?? 0);
  if (!msg || invalidReasonOf(msg) !== null) {
    return {
      msg: null,
      reason: st.lastError ? `上游无有效输出：${st.lastError}` : '模型输出无效（自动重试后仍未产出可用正文）',
    };
  }
  return { msg };
}
