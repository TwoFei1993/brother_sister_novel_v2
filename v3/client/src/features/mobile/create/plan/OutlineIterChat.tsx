/**
 * 对话大纲·迭代聊天（P2.3，移动端大纲分区）：聊某章怎么改 → 确认 → 生成新版本
 *
 * - 预读取书籍资料（反馈②）：useBookBrief 复用 loadAssembleAssets（与正文生成同源：按章绑定生效、
 *   并行拉取）注入提示词；每本书的大纲对话都是独立会话且「读过这本书」；顶部展示已读取摘要
 * - 关键词+按钮双通道（共识 D5）：AI 提示关键词时直接给【确认生成新版本】按钮（点击=发送关键词，同代码路径）
 * - 新版本 = 基于锁定章当前激活版本全文 + 对话累积要点重写，appendSwipe 追加（旧版本不动，自动命名 vN）
 * - 会话持久化（反馈：切分区回来对话丢失）：history+lockedIndex 按 workId 存 localStorage，卸载/切换不丢
 * - 后台任务属于任务槽，不属于组件实例：切分区、页面被杀都不丢回复，同一条回复只被一个实例应用
 *   （轮询链见 ../book-outline-chat/outline-poll-chain；重写任务见 ./outline-iter-chat/useChapterRewrite）
 * - 视图件在 ./outline-iter-chat/（目标章区 / 对话流 / 输入区），本文件只留会话与迭代回复的编排
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { Message } from '@shared/message';
import type { Work } from '@shared/work';

import { clearPending, consumeResult, submitTask } from '../../../../lib/llmTask';
import { useSettingsStore } from '../../../../stores/settings';
import {
  ITER_KEYWORD,
  buildIterChatMessages,
  hitsIterKeyword,
  loadIterChat,
  parseIterReply,
  saveIterChat,
} from '../../../planner/iter-llm';
import { createOutlinePollChains } from './book-outline-chat/outline-poll-chain';
import { useBookBrief } from './useBookBrief';
import IterComposer from './outline-iter-chat/IterComposer';
import IterTargetBar from './outline-iter-chat/IterTargetBar';
import IterTranscript from './outline-iter-chat/IterTranscript';
import {
  ITER_FAIL_NOTE,
  appendStoredTurns,
  consumePendingRewrites,
  toChapterRefs,
  type ChapterMsg,
  type ChatLine,
} from './outline-iter-chat/iter-chat-helpers';
import { useChapterRewrite } from './outline-iter-chat/useChapterRewrite';

const ITER_PENDING_NOTE = '⏳ 已转后台生成——切出去干别的，回来自动继续。';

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
  /** 后台轮询链（迭代槽 + 按章号分的重写槽）：每槽一条链，完成时只通知挂载着的实例 */
  const chains = useMemo(() => createOutlinePollChains(), []);
  /** 是否挂载：已卸载的实例（提交请求在途时切走）不再改会话内存，只往存储追加 */
  const mountedRef = useRef(false);

  /** 最新会话的 ref 镜像：appendTurns 以它为事实源（setState + 落盘同步写），卸载 cleanup 用 ref 兜底保存最后一轮 */
  const latestRef = useRef({ history, lockedIndex });
  latestRef.current = { history, lockedIndex };
  /** 最新章节 / 回调的 ref 镜像：重写在途期间章节可能被改，链完成时的回调拿的是发起那次渲染的闭包 */
  const latestChaptersRef = useRef(chapters);
  latestChaptersRef.current = chapters;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const id = work.id;
    return () => saveIterChat(id, latestRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work.id]);

  // 会话变化即落盘（挂载恢复 + 每次变更持久化）
  useEffect(() => {
    saveIterChat(work.id, { history, lockedIndex });
  }, [work.id, history, lockedIndex]);

  const chapterRefs = useMemo(() => toChapterRefs(chapters), [chapters]);
  const locked = chapters.find(({ msg }) => msg.chapter!.index === lockedIndex) ?? null;
  const rewrite = useChapterRewrite({
    work,
    bookBrief: briefOk ? bookBrief : undefined,
    chains,
    latestChapters: latestChaptersRef,
    onDone: onDoneRef,
    appendTurns,
    setBusy,
    scrollBottom,
  });

  // 后台结果恢复（mount 一次）：切出期间已完成的回复直接消费，没完成的接上轮询链；重写同理
  useEffect(() => {
    mountedRef.current = true;
    chains.revive();
    // 旧版遗留的不带作品 id 的 outline-iter 槽已无人写入（提交侧按作品分槽）：清掉，且不当本书回复
    void consumeResult('outline-iter');
    clearPending('outline-iter');
    const done = consumeResult(iterSlot);
    if (done !== null) applyIterReply(done);
    else resumeIterTask();
    for (const chapterIdx of consumePendingRewrites(work.id, rewrite.applyRewrite)) rewrite.resume(chapterIdx);
    return () => {
      mountedRef.current = false;
      chains.dispose(); // 卸载后链完成不再通知本实例；结果留在槽里，下次挂载消费
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work.id, chains]);

  function scrollBottom(): void {
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
  }

  /** 追加对话轮并显式落盘：以 ref 为唯一事实源，setState + 落盘同步写。
   *  已卸载时只往存储追加——此刻挂载着的可能是别的实例，不能拿旧快照整段落盘盖掉它 */
  function appendTurns(lines: ChatLine[]): ChatLine[] {
    if (!mountedRef.current) {
      appendStoredTurns(work.id, lines);
      return [];
    }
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

  /** 大纲迭代回复应用（只由挂载中的实例执行）：锁定章跟随 → 追加对话流并落盘，随手消费结果槽 */
  function applyIterReply(raw: string): void {
    void consumeResult(iterSlot);
    const parsed = parseIterReply(raw);
    if (parsed?.chapterIndex != null) setLocked(parsed.chapterIndex);
    appendTurns([{ role: 'assistant', content: parsed?.reply ?? raw }]); // 解析失败：原文当回复显示
    scrollBottom();
  }

  /** 接上本书迭代任务的轮询链（页面冻结断点安全：server 任务继续，回来重启轮询） */
  function resumeIterTask(): boolean {
    return chains.resume(iterSlot, {
      onPending: () => setBusy(true),
      onReply: applyIterReply,
      onFail: () => {
        appendTurns([{ role: 'assistant', content: ITER_FAIL_NOTE }]);
        scrollBottom();
      },
      onSettled: () => setBusy(false),
    });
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
        if (!(await rewrite.start(brief, locked.msg))) setBusy(false);
      } catch (err) {
        appendTurns([{ role: 'assistant', content: `⚠️ 重写失败：${err instanceof Error ? err.message : '未知错误'}，请重试。` }]);
        scrollBottom();
        setBusy(false);
      }
      return;
    }

    // 大纲生成后台化（切出 App 继续生成——手机锁屏/切后台安全）：server 任务执行。
    // 链只属于任务槽：提交在途时切走的实例，提交完成后照样起链，回复由那时挂载着的实例应用
    setBusy(true);
    try {
      const prefs = useSettingsStore.getState().llmPrefs;
      const messages = buildIterChatMessages({ workTitle: work.title, chapters: chapterRefs, history, userText: text, bookBrief: briefOk ? bookBrief : undefined });
      await submitTask(iterSlot, {
        source: prefs.source,
        model: prefs.model,
        messages,
        params: { max_tokens: 16000, temperature: prefs.temperature },
        thinking: prefs.thinking !== false,
        label: '大纲迭代',
      });
    } catch {
      appendTurns([{ role: 'assistant', content: ITER_FAIL_NOTE }]);
      scrollBottom();
      setBusy(false);
      return;
    }
    if (mountedRef.current) {
      appendTurns([{ role: 'assistant', content: ITER_PENDING_NOTE }]);
      scrollBottom();
    }
    resumeIterTask();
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
