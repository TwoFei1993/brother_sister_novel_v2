/**
 * 作品域 store（设计 §7.2 workStore）：当前作品 + 消息流窗口（会话缓存）
 *
 * - loadWork：GET work 全量 + tail=50 尾部窗口（§4.6 打开作品默认窗口）
 * - loadOlder：before 游标向上翻页，prependOlder 插入头部（幂等去重）
 * - upsertLocal：生成入库成功后的本地同步（同 id 替换，新消息按时间追加尾部）
 * - updateSwipe：小说按版本 ID 切换，聊天保留原 PATCH，失败只回滚本次修改
 * 持久化全在服务端，本 store 仅为会话缓存；离开写作台 reset 释放。
 */
import { create } from 'zustand';

import { deleteMessage as deleteMessageApi, getWork, listMessages, patchMessage,selectChapterVersion } from '../api/works';
import type { Message } from '@shared/message';
import type { Work } from '@shared/work';

/** 尾部窗口大小（§4.6 默认 50 条） */
const TAIL_SIZE = 50;

interface WorkState {
  work: Work | null;
  messages: Message[];
  /** loadWork 进行中 */
  loading: boolean;
  /** loadWork 失败（网络/404） */
  loadError: boolean;
  /** 更早方向是否还有消息（向上翻页判据） */
  hasMore: boolean;
  /** loadOlder 进行中（防重复触发） */
  loadingOlder: boolean;
  loadWork: (id: string) => Promise<void>;
  /** 向上拉取更早一页（guard：无更多/加载中/空消息时静默跳过） */
  loadOlder: () => Promise<void>;
  /** 直接插入更早消息（去重合并，保持服务端顺序） */
  prependOlder: (older: Message[]) => void;
  /** 生成入库/本地构造后的同步：同 id 替换，新消息追加尾部 */
  upsertLocal: (message: Message) => void;
  /** 切书安全的入库：异步流程（润色 / 改名回滚 / 上架同步 / 接着写…）完成时，store 里仍是这本书才写。
   *  upsertLocal 找不到 id 会追加到末尾——期间切了书，旧书的消息会被追加进新书的列表与上下文。
   *  返回是否真的写了（false=期间切了书），调用方可据此跳过随后的 UI 动作 */
  upsertLocalFor: (workId: string, message: Message) => boolean;
  /** 切换某条消息的 swipe 候选：本地即改 + PATCH 持久化（失败回滚） */
  updateSwipe: (messageId: string, swipeId: number) => Promise<void>;
  /** 删除单条消息（D3）：乐观移除 + DELETE 持久化 + 回拉全量 Work 同步 stats；
   *  失败按 createdAt 序回插原位并返回 false（调用方提示） */
  removeMessage: (messageId: string) => Promise<boolean>;
  /** 写回作品对象（保存设置、记忆、绑定等异步流程完成时调用）。结果属于别的书就不写，返回是否真的写了 */
  setWork: (work: Work) => boolean;
  reset: () => void;
}

const INITIAL = {
  work: null,
  messages: [],
  loading: false,
  loadError: false,
  hasMore: false,
  loadingOlder: false,
};

/** 按 id 去重合并两段消息（先到者优先，保持各自相对顺序） */
function mergeById(base: Message[], incoming: Message[]): Message[] {
  const seen = new Set(base.map((m) => m.id));
  return [...base, ...incoming.filter((m) => !seen.has(m.id))];
}

/** loadWork 请求序号（模块级，与 duanju store 的 loadSeq 同款）：快速切书时旧响应后到不得覆盖新书 */
let loadSeq = 0;

export const useWorkStore = create<WorkState>()((set, get) => ({
  ...INITIAL,

  loadWork: async (id) => {
    const seq = ++loadSeq;
    set({ ...INITIAL, loading: true });
    try {
      const [work, page] = await Promise.all([getWork(id), listMessages(id, { tail: TAIL_SIZE })]);
      // 已被更新的 loadWork 取代（URL 是 B、A 的响应后到）：丢弃，否则后续生成会写到 A
      if (seq !== loadSeq) return;
      set({
        work,
        messages: page.messages,
        hasMore: page.hasMore ?? false,
        loading: false,
        loadError: false,
      });
    } catch {
      if (seq !== loadSeq) return; // 旧请求的失败不得把新书的成功覆盖成 loadError
      set({ loading: false, loadError: true });
    }
  },

  loadOlder: async () => {
    const { hasMore, loadingOlder, loading, messages, work } = get();
    if (!hasMore || loadingOlder || loading || messages.length === 0 || !work) return;
    set({ loadingOlder: true });
    try {
      const page = await listMessages(work.id, { before: messages[0].id, limit: TAIL_SIZE });
      if (get().work?.id !== work.id) return;
      set((s) => ({
        messages: mergeById(page.messages, s.messages), // 旧窗口在前，新窗口接尾
        hasMore: page.hasMore ?? false,
        loadingOlder: false,
      }));
    } catch {
      // 期间切了书：迟到的失败不得清掉新书的 loadingOlder（否则新书的翻页可被重复触发）
      if (get().work?.id !== work.id) return;
      set({ loadingOlder: false }); // 翻页失败静默保留当前窗口，可再次触发
    }
  },

  prependOlder: (older) => set((s) => ({ messages: mergeById(older, s.messages) })),

  upsertLocal: (message) =>
    set((s) => {
      const idx = s.messages.findIndex((m) => m.id === message.id);
      if (idx < 0) return { messages: [...s.messages, message] };
      const next = [...s.messages];
      next[idx] = message;
      return { messages: next };
    }),

  upsertLocalFor: (workId, message) => {
    if (get().work?.id !== workId) return false; // 期间切了书：旧书的消息不进新书
    get().upsertLocal(message);
    return true;
  },

  updateSwipe: async (messageId, swipeId) => {
    const { work, messages } = get();
    if (!work) return;
    const target = messages.find((m) => m.id === messageId);
    if (!target || !target.swipes[swipeId]) return;
    const updated: Message = { ...target, swipeId, content: target.swipes[swipeId]!.content };
    set((s) => ({
      messages: s.messages.map((m) => (m.id === messageId ? updated : m)),
    }));
    try {
      if(!target.chapter){
        await patchMessage(work.id, updated);
        return;
      }
      const base=target.swipes[target.swipeId];
      if(!base)throw new Error('当前版本不存在');
      const saved=await selectChapterVersion(work.id,messageId,{
        versionId:base.id,content:target.content,
        candidate:{versionId:target.swipes[swipeId]!.id,content:updated.content},
      });
      if(get().messages.includes(updated))get().upsertLocalFor(work.id,saved);
    } catch (err) {
      console.warn('[workStore] swipe 切换持久化失败', err);
      if(target.chapter&&get().work?.id===work.id&&get().messages.includes(updated))
        alert(err instanceof Error?err.message:'切换版本失败，请刷新后重试');
      set((s) => s.work?.id===work.id && s.messages.includes(updated) ? {
        messages: s.messages.map((m) => m===updated ? target : m),
      } : s);
    }
  },

  // 切书守卫：请求在途时用户切到了别的书，这次结果属于旧书，不进 store——否则 store 会变成
  // 「作品是 A、消息是 B」，此时在 B 页面点生成，新章节会写进 A 的消息流。
  // 旧书的改动已经落在服务端，回到那本书时重新加载即可看到。所有「保存后写回作品」的调用方
  // （设置、记忆、绑定、风格各面板）都经过这里，不必各自判断
  setWork: (work) => {
    const current = get().work;
    if (current && current.id !== work.id) return false;
    set({ work });
    return true;
  },
  // 离开书页 reset 时也作废在途的 loadWork（否则响应回来会把刚离开的书重新装进 store）
  reset: () => {
    loadSeq++;
    set({ ...INITIAL });
  },

  removeMessage: async (messageId) => {
    const { work, messages } = get();
    if (!work) return false;
    const target = messages.find((m) => m.id === messageId);
    if (!target) return false;
    // 乐观移除：章节计数（h1）与气泡流立即反映删除
    set((s) => ({ messages: s.messages.filter((m) => m.id !== messageId) }));
    // 删除期间用户可能已切到另一本书：回拉的 Work / 回插的消息都不得进新书（同 loadOlder 的守卫）
    const stillSame = (): boolean => get().work?.id === work.id;
    try {
      await deleteMessageApi(work.id, messageId);
      // stats 快照随服务端重算（updateWorkStats），回拉全量保持 h1/书架口径一致
      const fresh = await getWork(work.id);
      if (stillSame()) set({ work: fresh });
      return true;
    } catch (err) {
      console.warn('[workStore] 删除消息持久化失败，已回滚', err);
      if (!stillSame()) return false;
      // 按 createdAt 序回插原位（窗口消息即按时间序），不破坏消息流顺序
      set((s) => {
        const next = [...s.messages];
        const idx = next.findIndex((m) => m.createdAt > target.createdAt);
        next.splice(idx < 0 ? next.length : idx, 0, target);
        return { messages: next };
      });
      return false;
    }
  },
}));
