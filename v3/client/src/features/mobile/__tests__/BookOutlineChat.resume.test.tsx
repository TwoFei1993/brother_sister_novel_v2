/**
 * 书内「全书策划对话」（手机端大纲分区）的后台结果不会重复应用
 *
 * 回复由 waitAndStore 落到结果槽，再进对话流。应用后若不清结果槽，切到别的分区再切回来
 * （组件重新挂载）时，挂载逻辑会把残留的结果再应用一遍——每切一次多一条重复的 AI 回复。
 *
 * 两条路径会把同一条回复落两次：
 * - 轮询链 L1 在途时切后台再切回：visibilitychange 再起一条 L2，两链同拍完成——L1 应用并清槽，
 *   L2 被 guard 拒绝却已把结果写回槽，残留结果在下次挂载被再应用
 * - 生成期间切分区（卸载）：旧链在后台仍会跑完，重挂后新实例又起一条——两个实例各应用一次
 *   （此前内容相同看不出来，这里按 saveChat 的调用次数区分）
 *
 * 真实 lib/llmTask + fake timers 跨过 3s 轮询间隔 + stub 全局 fetch；网络依赖模块级 mock，不触网。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultNovelSettings, type Work } from '@shared/work';

import { loadChat, saveChat } from '../../planner/book-planner';
import BookOutlineChat from '../create/plan/BookOutlineChat';

const prefs = vi.hoisted(() => ({ llmPrefs: { source: 'minimax', model: 'm1', temperature: 0.7, thinking: true } }));

vi.mock('../../../api/works', () => ({ updateWork: vi.fn(), getWork: vi.fn(), createWork: vi.fn() }));
vi.mock('../../../stores/settings', () => ({
  useSettingsStore: Object.assign((sel: (s: typeof prefs) => unknown) => sel(prefs), { getState: () => prefs }),
}));
// 「应用到资料 / 回滚」不在本测试范围内
vi.mock('../create/plan/book-outline-apply', () => ({ applyProposalToBook: vi.fn(), restoreBookSlice: vi.fn() }));
// 会话落盘计数（真实实现，只是可观测）——「只应用一次」看它被调了几次
vi.mock('../../planner/book-planner', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../planner/book-planner')>();
  return { ...orig, saveChat: vi.fn(orig.saveChat) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom 未实现 scrollTo：组件 scrollBottom 的 rAF 回调会调它，补个 no-op
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: vi.fn() });

const work = {
  id: 'w1',
  revision: 1,
  title: '测试书',
  mode: 'novel',
  genre: 'hunhe',
  settings: defaultNovelSettings,
} as unknown as Work;
const REPLY_TEXT = '建议把主角的动机提前到第一章。';
const REPLY = JSON.stringify({ reply: REPLY_TEXT, questions: [] });
const TASK_KEY = 'v3-bg-task-book-outline-w1';
const RESULT_KEY = 'v3-bg-result-book-outline-w1';

const roots: Root[] = [];

/** 挂载 = 进入「大纲」分区；卸载 = 切到别的分区 */
async function mount(): Promise<{ container: HTMLElement; unmount: () => Promise<void> }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<BookOutlineChat work={work} onApplied={vi.fn()} />);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      const i = roots.indexOf(root);
      if (i >= 0) roots.splice(i, 1);
    },
  };
}

async function send(container: HTMLElement, text: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('[data-testid="book-outline-input"]');
  if (!input) throw new Error('missing book-outline-input');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="book-outline-send"]');
  if (!btn) throw new Error('missing book-outline-send');
  await act(async () => {
    btn.click();
  });
}

/** 跨过一轮 3s 轮询（waitAndStore 的 setTimeout），并让 promise 链跑完 */
async function tickPoll(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
}

/** App 切后台再切回（组件不卸载）：触发 visibilitychange */
async function backToForeground(): Promise<void> {
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

const jsonResponse = (body: unknown): Response => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(saveChat).mockClear();
});

afterEach(async () => {
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('BookOutlineChat 后台结果不重复应用', () => {
  it('回复进对话流后清结果槽；切分区回来对话不被重复追加', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REPLY }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await mount();
    const opening = loadChat('w1').turns.length; // 组件自带一条开场欢迎语
    expect(opening).toBe(1);
    await send(first.container, '我想写一个修仙故事');
    expect(localStorage.getItem(TASK_KEY)).toBe('t1');
    expect(loadChat('w1').turns).toHaveLength(opening + 1); // 欢迎语 + 用户提问
    await tickPoll();

    expect(loadChat('w1').turns.map((t) => t.role)).toEqual(['assistant', 'user', 'assistant']);
    expect(loadChat('w1').turns[2]?.text).toBe(REPLY_TEXT);
    expect(localStorage.getItem(RESULT_KEY)).toBeNull(); // 修复前：结果槽残留

    await first.unmount();
    const second = await mount(); // 切分区回来
    expect(loadChat('w1').turns).toHaveLength(opening + 2); // 修复前：多一条（同一条回复被再应用一遍）
    await second.unmount();
  });

  it('轮询链在途时切后台再切回：不再起第二条链（否则第二条被拒后结果槽残留，下次挂载再应用一遍）', async () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REPLY }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await mount();
    const opening = loadChat('w1').turns.length;
    await send(first.container, '我想写一个修仙故事');
    expect(localStorage.getItem(TASK_KEY)).toBe('t1'); // L1 在途（还没轮询）
    await backToForeground(); // 切后台再切回
    await tickPoll(); // 在途的链（修复前是两条）同拍完成

    expect(loadChat('w1').turns).toHaveLength(opening + 2);
    expect(loadChat('w1').turns.filter((t) => t.text === REPLY_TEXT)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(1); // 只轮询了一拍
    expect(localStorage.getItem(RESULT_KEY)).toBeNull(); // 修复前：L2 被拒后结果槽残留

    await first.unmount();
    const second = await mount(); // 再切一次分区
    expect(loadChat('w1').turns).toHaveLength(opening + 2); // 修复前：+3（残留结果被再应用）
    expect(loadChat('w1').turns.filter((t) => t.text === REPLY_TEXT)).toHaveLength(1);
    await second.unmount();
  });

  it('切出期间才完成的回复：回来时只应用一次（旧实例的链不再落盘），再切一次不重复', async () => {
    vi.useFakeTimers();
    let polls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') return jsonResponse({ taskId: 't1' });
        polls += 1;
        // 第一次轮询：还在跑；之后：完成
        return jsonResponse(polls === 1 ? { status: 'running' } : { status: 'done', text: REPLY });
      }),
    );

    const first = await mount();
    const opening = loadChat('w1').turns.length;
    await send(first.container, '我想写一个修仙故事');
    const writesBeforeReply = vi.mocked(saveChat).mock.calls.length; // 开场 + 发送时的落盘
    await tickPoll(); // 第一拍：running
    await first.unmount(); // 生成期间切走

    const second = await mount(); // 切回来：pending 任务续跑
    expect(loadChat('w1').turns).toHaveLength(opening + 1); // 还没完成
    await tickPoll(); // 旧链（已卸载实例的）与新链都完成
    expect(loadChat('w1').turns).toHaveLength(opening + 2);
    expect(localStorage.getItem(RESULT_KEY)).toBeNull();
    // 只应用一次：回复只落盘一遍。修复前：两个实例各 commit 一次（内容相同，长度断言看不出来）
    expect(vi.mocked(saveChat).mock.calls.length).toBe(writesBeforeReply + 1);
    expect(vi.mocked(saveChat).mock.calls.filter(([, s]) => s.turns.some((t) => t.text === REPLY_TEXT))).toHaveLength(1);
    await second.unmount();

    const third = await mount();
    expect(loadChat('w1').turns).toHaveLength(opening + 2);
    await third.unmount();
  });

  it('切出期间完成、且没回来：结果留在结果槽里，下次挂载时应用一次', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REPLY })),
    );

    const first = await mount();
    const opening = loadChat('w1').turns.length;
    await send(first.container, '我想写一个修仙故事');
    await first.unmount(); // 发完就切走
    await tickPoll(); // 旧链在后台跑完

    expect(loadChat('w1').turns).toHaveLength(opening + 1); // 已卸载：不再往会话里写
    expect(localStorage.getItem(RESULT_KEY)).toBe(REPLY); // 结果留在槽里等下次挂载

    const second = await mount(); // 回来
    expect(loadChat('w1').turns).toHaveLength(opening + 2); // 挂载逻辑消费一次
    expect(loadChat('w1').turns.filter((t) => t.text === REPLY_TEXT)).toHaveLength(1);
    expect(localStorage.getItem(RESULT_KEY)).toBeNull();
    await second.unmount();
  });

  it('提交请求在途时切走：回来后回复照常出现，且只应用一次', async () => {
    vi.useFakeTimers();
    let releasePost: (r: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      async (_url: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Promise<Response>((resolve) => { releasePost = resolve; }) : jsonResponse({ status: 'done', text: REPLY }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await mount();
    const opening = loadChat('w1').turns.length;
    await send(first.container, '我想写一个修仙故事');
    expect(localStorage.getItem(TASK_KEY)).toBeNull(); // 提交还没返回
    await first.unmount(); // 提交在途时切走

    const second = await mount(); // 切回来：此刻槽里还没有任务
    await act(async () => {
      releasePost(jsonResponse({ taskId: 't-inflight' })); // 旧实例的提交这才返回
    });
    expect(localStorage.getItem(TASK_KEY)).toBe('t-inflight');
    expect(second.container.querySelector<HTMLButtonElement>('[data-testid="book-outline-send"]')?.disabled).toBe(true); // 得知有链在途

    await tickPoll();
    expect(loadChat('w1').turns.map((t) => t.role)).toEqual(['assistant', 'user', 'assistant']); // 修复前：回复被拒，对话停在用户提问
    expect(second.container.textContent).toContain(REPLY_TEXT);
    expect(loadChat('w1').turns.filter((t) => t.text === REPLY_TEXT)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(1);
    expect(localStorage.getItem(RESULT_KEY)).toBeNull();

    await second.unmount();
    const third = await mount();
    expect(loadChat('w1').turns.filter((t) => t.text === REPLY_TEXT)).toHaveLength(1);
  });
});
