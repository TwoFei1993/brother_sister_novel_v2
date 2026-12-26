/**
 * 章节迭代聊天的「重写锁定章」后台任务（自 ../OutlineIterChat.tsx 拆出）：提交、接入轮询链、结果应用。
 *
 * 只由挂载中的实例执行：轮询链属于任务槽，完成时通知的是当时挂载着的实例
 * （见 ../book-outline-chat/outline-poll-chain）——已卸载的实例不再写章节、不再回调宿主，
 * 否则用户切去正文分区改这一章，几十秒后会被旧章节整行覆盖，还会被强行弹去「版本」分区。
 */
import type { RefObject } from 'react';

import type { Message } from '@shared/message';
import type { Work } from '@shared/work';

import { patchMessage } from '../../../../../api/works';
import { appendSwipe } from '../../../../../hooks/generation-flow';
import { submitTask } from '../../../../../lib/llmTask';
import { useSettingsStore } from '../../../../../stores/settings';
import { useWorkStore } from '../../../../../stores/work';
import { buildRewriteMessages } from '../../../../planner/iter-llm';
import type { OutlinePollChains } from '../book-outline-chat/outline-poll-chain';
import { clearRewriteResult, rewriteApplyKey, rewriteSlot, type ChapterMsg, type ChatLine } from './iter-chat-helpers';

export interface ChapterRewriteHost {
  work: Work;
  /** 预读取的书籍资料（没读成功就不注入） */
  bookBrief?: string;
  /** 后台轮询链（与迭代回复共用同一个）：每槽一条链，完成时只通知挂载着的实例 */
  chains: OutlinePollChains;
  /** 此刻最新的章节：重写要跑几十秒，应用时不能用发起时闭包里的旧章节 */
  latestChapters: RefObject<readonly { msg: ChapterMsg }[]>;
  /** 新版本生成成功回调（宿主同步 store）；同样取最新的 */
  onDone: RefObject<(msg: Message) => void>;
  appendTurns: (lines: ChatLine[]) => void;
  setBusy: (busy: boolean) => void;
  scrollBottom: () => void;
}

export interface ChapterRewrite {
  /** 把已到达的重写结果应用为新版本（挂载恢复：结果槽里已有结果） */
  applyRewrite: (chapterIdx: number, text: string) => void;
  /** 提交锁定章的重写并接上轮询链；返回是否在途（提交失败抛错，由调用方提示） */
  start: (brief: string, locked: ChapterMsg | null) => Promise<boolean>;
  /** 接上某章重写任务的轮询链（挂载恢复：页面被杀 / 切出期间还没跑完） */
  resume: (chapterIdx: number) => boolean;
}

export function useChapterRewrite(host: ChapterRewriteHost): ChapterRewrite {
  const { work, chains } = host;

  /** 重写结果的应用：appendSwipe 新版本 + 持久化 + onDone，然后清掉该章的结果槽与登记键（不清则下次挂载
   *  再应用一遍）。基于此刻最新的章节生成——用发起时的旧章节会把这期间的改动整行覆盖掉 */
  function applyRewrite(chapterIdx: number, text: string): void {
    const target = host.latestChapters.current.find(({ msg }) => msg.chapter!.index === chapterIdx)?.msg;
    if (!target) {
      clearRewriteResult(work.id, chapterIdx); // 章已不存在：结果无处应用，丢弃
      return;
    }
    const prefs = useSettingsStore.getState().llmPrefs;
    const updated = appendSwipe(target, text, { generationMs: 0, model: prefs.model, tokenCount: 0 });
    // 期间切了书：新版本仍持久化到原书（回那本书时可见），不进当前书的列表
    useWorkStore.getState().upsertLocalFor(work.id, updated);
    patchMessage(work.id, updated).catch(() => console.warn('[OutlineIterChat] 新版本持久化失败'));
    host.onDone.current(updated);
    host.appendTurns([
      { role: 'assistant', content: `✅ 新版本已生成（${updated.swipes.at(-1)?.name}），可在「版本」分区查看切换；旧版本原样保留。` },
    ]);
    host.scrollBottom();
    clearRewriteResult(work.id, chapterIdx);
  }

  function resume(chapterIdx: number): boolean {
    return chains.resume(rewriteSlot(work.id, chapterIdx), {
      onPending: () => host.setBusy(true),
      onReply: (text) => applyRewrite(chapterIdx, text),
      onFail: (err) => {
        host.appendTurns([{ role: 'assistant', content: `⚠️ 重写失败：${err instanceof Error ? err.message : '未知错误'}，请重试。` }]);
        host.scrollBottom();
        clearRewriteResult(work.id, chapterIdx); // 没有结果可等：登记一并清掉，否则每次挂载都白扫一遍
      },
      onSettled: () => host.setBusy(false),
    });
  }

  async function start(brief: string, locked: ChapterMsg | null): Promise<boolean> {
    if (!locked) return false;
    const chapterIdx = locked.chapter.index;
    const prefs = useSettingsStore.getState().llmPrefs;
    await submitTask(rewriteSlot(work.id, chapterIdx), {
      source: prefs.source,
      model: prefs.model,
      messages: buildRewriteMessages({
        workTitle: work.title,
        chapter: { index: chapterIdx, title: locked.chapter.title, content: locked.swipes[locked.swipeId]?.content ?? '' },
        brief,
        bookBrief: host.bookBrief,
      }),
      thinking: prefs.thinking !== false,
      params: { max_tokens: 16000, temperature: prefs.temperature },
      label: `重写第${chapterIdx}章`,
    });
    // 登记键标记该章待应用。提交完成后无论本实例是否还在，链都起得起来，结果由那时挂载着的实例应用
    localStorage.setItem(rewriteApplyKey(work.id, chapterIdx), JSON.stringify({ brief, model: prefs.model }));
    return resume(chapterIdx);
  }

  return { applyRewrite, start, resume };
}
