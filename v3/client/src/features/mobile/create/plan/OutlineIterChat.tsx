/**
 * 对话大纲·迭代聊天（P2.3，移动端大纲分区）：聊某章怎么改 → 确认 → 生成新版本
 *
 * - 预读取书籍资料（反馈②）：useBookBrief 复用 loadAssembleAssets（与正文生成同源：按章绑定生效、
 *   并行拉取）注入提示词；每本书的大纲对话都是独立会话且「读过这本书」；顶部展示已读取摘要
 * - 关键词+按钮双通道（共识 D5）：AI 提示关键词时直接给【确认生成新版本】按钮（点击=发送关键词，同代码路径）
 * - 新版本 = 基于锁定章当前激活版本全文 + 对话累积要点重写，appendSwipe 追加（旧版本不动，自动命名 vN）
 * - 会话持久化（反馈：切分区回来对话丢失）：history+lockedIndex 按 workId 存 localStorage，卸载/切换不丢
 * - 视图件在 ./outline-iter-chat/（目标章区 / 对话流 / 输入区），本文件只留会话、后台任务与新版本应用的编排
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { GenerateMessage } from '../../../../api/llm';
import { generateTextOnce } from '../../../../api/llm';
import { submitTask, waitAndStore, taskPending, clearPending, consumeResult } from '../../../../lib/llmTask';
import { useWorkStore } from '../../../../stores/work';
import type { Message } from '@shared/message';
import type { Work } from '@shared/work';
import { useSettingsStore } from '../../../../stores/settings';
import { patchMessage } from '../../../../api/works';
import { appendSwipe } from '../../../../hooks/generation-flow';
import {
  ITER_KEYWORD,
  buildIterChatMessages,
  buildRewriteMessages,
  extractRewriteText,
  hitsIterKeyword,
  loadIterChat,
  parseIterReply,
  saveIterChat,
} from '../../../planner/iter-llm';
import { useBookBrief } from './useBookBrief';
import IterComposer from './outline-iter-chat/IterComposer';
import IterTargetBar from './outline-iter-chat/IterTargetBar';
import IterTranscript from './outline-iter-chat/IterTranscript';
import {
  ITER_FAIL_NOTE,
  clearRewriteResult,
  consumePendingRewrites,
  rewriteApplyKey,
  rewriteSlot,
  toChapterRefs,
  type ChapterMsg,
  type ChatLine,
} from './outline-iter-chat/iter-chat-helpers';

export default function OutlineIterChat({
  work,
  chapters,
  onDone,
}: {
  work: Work;
  chapters: readonly { msg: ChapterMsg }[];
  /** 新版本生成成功回调（父级同步 store） */
  onDone: (msg: Message) => void;
}) {
  const prefs = useSettingsStore((s) => s.llmPrefs);
  /** 惰性初始化读 localStorage（仅一次）：切分区卸载后回来，对话与锁定章原样恢复 */
  const [stored] = useState(() => loadIterChat(work.id));
  const [history, setHistory] = useState<ChatLine[]>(stored.history);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [lockedIndex, setLockedIndex] = useState<number | null>(stored.lockedIndex);
  const listRef = useRef<HTMLDivElement>(null);
  const { brief: bookBrief, stat: briefStat, ok: briefOk } = useBookBrief(work);
  /** 大纲迭代后台任务槽（按作品分槽：结果 key 带作品 id，重载后只有本书消费得到） */
  const iterSlot = `outline-iter-${work.id}`;
  /** 挂载续跑链的令牌：effect 重跑（StrictMode 双挂载）后旧链作废，同一条回复不应用两次 */
  const resumeTokenRef = useRef(0);

  // 最新会话的 ref 镜像 + 卸载落盘：AI 回复到达时组件可能已卸载（用户发完消息就切分区），
  // 变更 useEffect 不再运行——卸载 cleanup 用 ref 兜底保存最后一轮（巡检修复）
  const latestRef = useRef({ history, lockedIndex });
  latestRef.current = { history, lockedIndex };
  useEffect(() => {
    const id = work.id;
    return () => saveIterChat(id, latestRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work.id]);

  // 会话变化即落盘（挂载恢复 + 每次变更持久化）
  useEffect(() => {
    saveIterChat(work.id, { history, lockedIndex });
  }, [work.id, history, lockedIndex]);

  // 后台生成结果恢复（mount 一次）：大纲迭代回复追加进对话流；章节重写结果应用为新版本
  useEffect(() => {
    // 旧版遗留的不带作品 id 的 outline-iter 槽已无人写入（提交侧按作品分槽）：清掉，且不当本书回复
    void consumeResult('outline-iter');
    clearPending('outline-iter');
    // 本书 slot：切出期间已完成的回复直接消费；还没完成的续跑轮询（结果落到对话流）
    const done = consumeResult(iterSlot);
    if (done !== null) applyIterReply(done);
    else resumeIterTask();
    // outline-rewrite slot 的结果应用（meta 持久化了 brief/model）
    consumePendingRewrites(work.id, applyRewrite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work.id]);

  const chapterRefs = useMemo(() => toChapterRefs(chapters), [chapters]);
  const locked = chapters.find(({ msg }) => msg.chapter!.index === lockedIndex) ?? null;

  function scrollBottom(): void {
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
  }

  /** 追加对话轮并显式落盘（巡检修复）：卸载后 setHistory 是 no-op 且渲染期 ref 同步不再运行，
   *  只靠 useEffect/unmount cleanup 会丢最后一轮——以 ref 为唯一事实源，setState+落盘同步写 */
  function appendTurns(lines: ChatLine[]): ChatLine[] {
    const next = [...latestRef.current.history, ...lines];
    latestRef.current = { history: next, lockedIndex: latestRef.current.lockedIndex };
    setHistory(next);
    saveIterChat(work.id, latestRef.current);
    return next;
  }

  /** 更新锁定章并同步落盘（同 appendTurns 语义） */
  function setLocked(idx: number | null): void {
    latestRef.current = { history: latestRef.current.history, lockedIndex: idx };
    setLockedIndex(idx);
    saveIterChat(work.id, latestRef.current);
  }

  /** 大纲迭代回复应用（提交后的轮询链 / 挂载续跑共用）：锁定章跟随 → 追加对话流并落盘。
   *  waitAndStore 返回时已把结果写进结果槽——回复进了会话存储就随手消费掉，否则下次挂载
   *  consumeResult 会把同一条回复再追加一遍 */
  function applyIterReply(raw: string): void {
    void consumeResult(iterSlot);
    const parsed = parseIterReply(raw);
    if (parsed?.chapterIndex != null) setLocked(parsed.chapterIndex);
    appendTurns([{ role: 'assistant', content: parsed?.reply ?? raw }]); // 解析失败：原文当回复显示
    scrollBottom();
  }

  /** 续跑 pending 的大纲迭代任务（断点安全：页面冻结/被杀时 server 任务继续，回来重启轮询）。
   *  卸载不作废令牌——切分区后链完成仍要落盘，下次进来从会话存储恢复（与 send() 的链同语义） */
  function resumeIterTask(): void {
    if (!taskPending(iterSlot)) return;
    const token = ++resumeTokenRef.current;
    setBusy(true);
    void waitAndStore(iterSlot)
      .then((raw) => {
        if (resumeTokenRef.current === token) applyIterReply(raw);
      })
      .catch(() => {
        if (resumeTokenRef.current === token) appendTurns([{ role: 'assistant', content: ITER_FAIL_NOTE }]);
      })
      .finally(() => {
        if (resumeTokenRef.current === token) setBusy(false);
      });
  }

  async function callLlm(messages: GenerateMessage[]): Promise<string> {
    // generateTextOnce：思考跟随用户设置 + 空输出自动加倍预算重试一次（推理模型思考吃满预算的通用兜底）
    return generateTextOnce(
      {
        source: prefs.source,
        model: prefs.model,
        messages,
        temperature: prefs.temperature,
        maxTokens: 16000,
        thinking: prefs.thinking !== false,
      },
      16000,
    ).then(extractRewriteText);
  }

  async function rewriteLockedChapter(brief: string): Promise<void> {
    if (!locked) return;
    const target = locked.msg;
    const active = target.swipes[target.swipeId];
    const chapterIdx = target.chapter!.index;
    const slot = rewriteSlot(work.id, chapterIdx);
    appendTurns([{ role: 'assistant', content: `⏳ 已转后台重写第${chapterIdx}章——切出去干别的，回来自动成为新版本…` }]);
    scrollBottom();
    const prefs2 = useSettingsStore.getState().llmPrefs;
    await submitTask(slot, {
      source: prefs2.source,
      model: prefs2.model,
      messages: buildRewriteMessages({
        workTitle: work.title,
        chapter: { index: chapterIdx, title: target.chapter!.title, content: active?.content ?? '' },
        brief,
        bookBrief: briefOk ? bookBrief : undefined,
      }),
      thinking: prefs2.thinking !== false,
      params: { max_tokens: 16000, temperature: prefs2.temperature },
      label: `重写第${chapterIdx}章`,
    });
    // 后台完成后的应用（mount 恢复执行）：结果落 localStorage → 登记键标记该章待应用
    localStorage.setItem(rewriteApplyKey(work.id, chapterIdx), JSON.stringify({ brief, model: prefs2.model }));
    const text = await waitAndStore(slot).catch(async (err: Error) => {
      appendTurns([{ role: 'assistant', content: `⚠️ 重写失败：${err.message}，请重试。` }]);
      scrollBottom();
      return '';
    });
    if (!text) return;
    applyRewrite(chapterIdx, text);
    scrollBottom();
  }

  /** 后台重写结果的应用（在线完成 / 挂载恢复共用）：appendSwipe 新版本 + 持久化 + onDone。
   *  应用后清掉该章的重写结果槽与登记键（在线路径 waitAndStore 已落盘，不清则下次挂载再应用一遍） */
  function applyRewrite(chapterIdx: number, text: string): void {
    const target = chapters.find(({ msg }) => msg.chapter!.index === chapterIdx)?.msg;
    if (!target) {
      clearRewriteResult(work.id, chapterIdx); // 章已不存在：结果无处应用，丢弃（否则在线路径残留）
      return;
    }
    const prefs2 = useSettingsStore.getState().llmPrefs;
    const updated = appendSwipe(target, text, { generationMs: 0, model: prefs2.model, tokenCount: 0 });
    // 期间切了书：新版本已持久化到原书，但不进当前书的列表（宿主 onDone 同样按当前书兜底）
    useWorkStore.getState().upsertLocalFor(work.id, updated);
    try {
      void patchMessage(work.id, updated);
    } catch {
      console.warn('[OutlineIterChat] 新版本持久化失败');
    }
    onDone(updated);
    appendTurns([
      {
        role: 'assistant',
        content: `✅ 新版本已生成（${updated.swipes.at(-1)?.name}），可在「版本」分区查看切换；旧版本原样保留。`,
      },
    ]);
    scrollBottom();
    clearRewriteResult(work.id, chapterIdx);
  }

  async function send(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text || busy) return;
    setInput('');
    const history = appendTurns([{ role: 'user', content: text }]);
    scrollBottom();

    // 关键词命中：锁定章 + 有要点 → 直接重写（关键词等价确认按钮，同代码路径）
    if (hitsIterKeyword(text) && locked) {
      const brief = history.filter((l) => l.role === 'assistant').at(-1)?.content ?? '按对话中的意见修改';
      setBusy(true);
      try {
        await rewriteLockedChapter(brief);
      } catch (err) {
        // review #2：确认/重写主链路必须有错误兜底（generateTextOnce 空输出/4xx 抛错），不能 unhandled rejection
        appendTurns([{ role: 'assistant', content: `⚠️ 生成失败：${err instanceof Error ? err.message : '未知错误'}，请重试。` }]);
        scrollBottom();
      } finally {
        setBusy(false);
      }
      return;
    }

    // 大纲生成后台化（切出 App 继续生成——手机锁屏/切后台安全）：server 任务执行，回来消费
    setBusy(true);
    try {
      const messages = buildIterChatMessages({ workTitle: work.title, chapters: chapterRefs, history, userText: text, bookBrief: briefOk ? bookBrief : undefined });
      const prefs = useSettingsStore.getState().llmPrefs;
      await submitTask(iterSlot, {
        source: prefs.source,
        model: prefs.model,
        messages,
        params: { max_tokens: 16000, temperature: prefs.temperature },
        thinking: prefs.thinking !== false,
        label: '大纲迭代',
      });
      appendTurns([{ role: 'assistant', content: '⏳ 已转后台生成——切出去干别的，回来自动继续。' }]);
      scrollBottom();
      applyIterReply(await waitAndStore(iterSlot));
    } catch {
      appendTurns([{ role: 'assistant', content: ITER_FAIL_NOTE }]);
      scrollBottom();
    } finally {
      setBusy(false);
    }
  }

  /** 确认按钮：AI 回复提示了关键词时显示（点击=发送关键词） */
  const showConfirm = !busy && locked != null && history.some((l) => l.role === 'assistant' && l.content.includes(ITER_KEYWORD));

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="outline-iter-chat">
      {/* 锁定章提示 + 预读取摘要（反馈②：先读这本书的资料再聊） */}
      <IterTargetBar briefStat={briefStat} locked={locked} chapterRefs={chapterRefs} onPick={setLockedIndex} onClear={() => setLockedIndex(null)} />

      {/* 聊天流 */}
      <IterTranscript history={history} busy={busy} listRef={listRef} />

      <IterComposer
        showConfirm={showConfirm}
        onConfirm={() => void send(ITER_KEYWORD)}
        input={input}
        busy={busy}
        onInput={setInput}
        onSend={send}
      />
    </div>
  );
}
