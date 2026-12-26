/**
 * 对话大纲·迭代聊天（手机端大纲分区）的后台结果恢复测试（jsdom + createRoot，无 testing-library）
 *
 * 背景：提交按 `outline-iter-<workId>` 分槽落结果，而挂载恢复读的是不带作品 id 的旧 key——
 * 页面级重载（WebView 后台被杀 / F5）后服务端已完成的回复永远没人消费。
 *
 * - 真实 lib/llmTask（key 拼接是被测点）+ fake timers 跨过 3s 轮询间隔 + stub 全局 fetch
 * - 网络依赖模块级 mock，不触网
 * - 章节重写槽（outline-rewrite-<workId>-<章号>）应用后要清：否则切分区回来挂载逻辑读到残留结果再应用一遍
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';

import { patchMessage } from '../../../api/works';
import { appendSwipe } from '../../../hooks/generation-flow';
import { ITER_KEYWORD, loadIterChat, saveIterChat } from '../../planner/iter-llm';
import type { Work } from '@shared/work';

import OutlineIterChat from '../create/plan/OutlineIterChat';
import type { ChapterMsg } from '../create/panes/types';

const prefs = vi.hoisted(() => ({ llmPrefs: { source: 'minimax', model: 'm1', temperature: 0.7, thinking: true } }));

vi.mock('../../../api/llm', () => ({ generateTextOnce: vi.fn() }));
vi.mock('../../../api/works', () => ({ patchMessage: vi.fn(() => Promise.resolve()) }));
vi.mock('../../../hooks/generation-flow', () => ({ appendSwipe: vi.fn() }));
vi.mock('../../../stores/work', () => ({ useWorkStore: { getState: () => ({ upsertLocalFor: vi.fn() }) } }));
vi.mock('../../../stores/settings', () => ({
  useSettingsStore: Object.assign((sel: (s: typeof prefs) => unknown) => sel(prefs), { getState: () => prefs }),
}));
vi.mock('../create/plan/useBookBrief', () => ({ useBookBrief: () => ({ brief: '', stat: '', ok: false }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom 未实现 scrollTo：组件 scrollBottom 的 rAF 回调会调它，补个 no-op（同 DialogView.test 对 scrollTop 的处理）
Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: vi.fn() });

const work = { id: 'w1', title: '测试书' } as unknown as Work;
const REPLY = '第1章结尾可以加一场雨夜追逐，让主角在码头被堵。';
const TASK_KEY = 'v3-bg-task-outline-iter-w1';
const RESULT_KEY = 'v3-bg-result-outline-iter-w1';
/** 章节重写槽（按书 + 章号分）及其登记键 */
const REWRITE_RESULT_KEY = 'v3-bg-result-outline-rewrite-w1-1';
const REWRITE_APPLY_KEY = 'v3-outline-rewrite-apply-w1-1';

const roots: Root[] = [];

/** 挂载 = 进入「大纲·章节迭代」分区；卸载 = 切到别的分区。rerender = 父级传入最新的章节（期间别处改过） */
async function mount(
  chapters: readonly { msg: ChapterMsg }[] = [],
  onDone: (msg: Message) => void = vi.fn(),
): Promise<{
  container: HTMLElement;
  rerender: (chapters: readonly { msg: ChapterMsg }[], onDone: (msg: Message) => void) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const render = (chs: readonly { msg: ChapterMsg }[], done: (msg: Message) => void): Promise<void> =>
    act(async () => {
      root.render(<OutlineIterChat work={work} chapters={chs} onDone={done} />);
    });
  await render(chapters, onDone);
  return {
    container,
    rerender: render,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      const i = roots.indexOf(root);
      if (i >= 0) roots.splice(i, 1);
    },
  };
}

async function type(container: HTMLElement, text: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('[data-testid="iter-input"]');
  if (!input) throw new Error('missing iter-input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function send(container: HTMLElement, text: string): Promise<void> {
  await type(container, text);
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="iter-send-btn"]');
  if (!btn) throw new Error('missing iter-send-btn');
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

const jsonResponse = (body: unknown): Response => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks(); // 只清调用记录，保留 fakeAppendSwipe 装的实现
});

afterEach(async () => {
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('OutlineIterChat 后台结果恢复', () => {
  it('提交后页面重载：pending 任务续跑，服务端已完成的回复出现在对话流', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REPLY }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await mount();
    await send(first.container, '第1章太平淡');
    expect(fetchMock).toHaveBeenCalledTimes(1); // 只提交；轮询 3s 后才开始
    expect(localStorage.getItem(TASK_KEY)).toBe('t1');
    expect(first.container.textContent).toContain('已转后台生成');

    // 模拟页面级重载：旧页面的轮询链不复存在。轮询链是模块级登记的，清掉定时器会留下一条永远不结束的
    // 死链占着这个槽（之后的用例全被它挡住）——先让它在后台走完（登记随之撤销），再把现场恢复成
    // 「结果尚未落盘、任务还在跑」
    await first.unmount();
    await tickPoll();
    localStorage.removeItem(RESULT_KEY);
    localStorage.setItem(TASK_KEY, 't1');
    expect(localStorage.getItem(RESULT_KEY)).toBeNull();

    const second = await mount();
    expect(second.container.textContent).toContain('已转后台生成');
    expect(second.container.textContent).not.toContain(REPLY);
    await tickPoll();
    expect(second.container.textContent).toContain(REPLY);
    // 续跑后任务与结果槽都已消费干净
    expect(localStorage.getItem(TASK_KEY)).toBeNull();
    expect(localStorage.getItem(RESULT_KEY)).toBeNull();
    expect(loadIterChat('w1').history.at(-1)?.content).toBe(REPLY);
  });

  it('挂载时消费本书 slot 已落盘的结果：回复进对话流、锁定章跟随、结果 key 清除', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('测试里不应触网'); }));
    localStorage.setItem(RESULT_KEY, JSON.stringify({ reply: REPLY, chapterIndex: 3 }));
    const { container } = await mount();
    expect(container.textContent).toContain(REPLY);
    expect(localStorage.getItem(RESULT_KEY)).toBeNull();
    expect(loadIterChat('w1').lockedIndex).toBe(3);
  });

  it('清掉旧版不带作品 id 的残留 key，且不把残留内容当本书回复', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('测试里不应触网'); }));
    localStorage.setItem('v3-bg-result-outline-iter', '别的书留下的旧回复');
    localStorage.setItem('v3-bg-task-outline-iter', 'old-task');
    const { container } = await mount();
    expect(localStorage.getItem('v3-bg-result-outline-iter')).toBeNull();
    expect(localStorage.getItem('v3-bg-task-outline-iter')).toBeNull();
    expect(container.textContent).not.toContain('别的书留下的旧回复');
  });

  it('回复已进对话流后再切回来：不重复追加（waitAndStore 落盘的结果槽应用后即消费）', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REPLY })),
    );
    const first = await mount();
    await send(first.container, '第1章太平淡');
    await tickPoll();
    expect(first.container.textContent).toContain(REPLY);
    expect(localStorage.getItem(RESULT_KEY)).toBeNull(); // 应用后结果槽已消费
    await first.unmount();
    const second = await mount();
    expect(second.container.textContent!.split(REPLY).length).toBe(2); // 恰好出现一次
    expect(loadIterChat('w1').history.filter((l) => l.content === REPLY)).toHaveLength(1);
  });

  it('轮询在途时切走再切回：接上同一条链，不再起第二条', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REPLY }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await mount();
    await send(first.container, '第1章太平淡');
    await first.unmount(); // 旧实例的轮询链还在跑
    const second = await mount(); // 切回来
    await tickPoll();

    expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(1); // 修复前：两个实例各起一条
    expect(second.container.textContent!.split(REPLY).length).toBe(2);
    expect(loadIterChat('w1').history.filter((l) => l.content === REPLY)).toHaveLength(1);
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
    await send(first.container, '第1章太平淡');
    expect(localStorage.getItem(TASK_KEY)).toBeNull(); // 提交还没返回
    await first.unmount(); // 提交在途时切走

    const second = await mount(); // 切回来：此刻槽里还没有任务
    await act(async () => {
      releasePost(jsonResponse({ taskId: 't-inflight' })); // 旧实例的提交这才返回
    });
    await type(second.container, '再问一句');
    expect(second.container.querySelector<HTMLButtonElement>('[data-testid="iter-send-btn"]')?.disabled).toBe(true); // 得知有链在途，不能往同一槽再提交

    await tickPoll();
    expect(second.container.textContent).toContain(REPLY); // 修复前：回复落了盘，但当前页面看不见，下一条消息发出去就把它抹掉
    expect(loadIterChat('w1').history.filter((l) => l.content === REPLY)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(1);

    await second.unmount();
    const third = await mount();
    expect(loadIterChat('w1').history.filter((l) => l.content === REPLY)).toHaveLength(1);
  });
});

describe('OutlineIterChat 章节重写结果槽', () => {
  const REWRITE = '重写后的第一章全文：雨还在下，码头的灯一盏盏灭了。';
  const ch1: ChapterMsg = {
    id: 'm1',
    role: 'assistant',
    name: '小说家',
    content: '第一章原文',
    createdAt: 1,
    swipes: [aiVersion('第一章原文', 'v1', 1)],
    swipeId: 0,
    extra: {},
    chapter: { index: 1, title: '第一章' },
  };

  /** appendSwipe 的最小真实语义：追加一个新版本并切为激活（组件用 updated.swipes.at(-1).name 组织提示） */
  function fakeAppendSwipe(): void {
    vi.mocked(appendSwipe).mockImplementation((target: Message, text: string) => {
      const version = aiVersion(text, `v${target.swipes.length + 1}`, 2);
      return { ...target, content: text, swipes: [...target.swipes, version], swipeId: target.swipes.length };
    });
  }

  /** 重写任务：提交即受理，状态查询即完成 */
  function stubRewriteServer(): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REWRITE })),
    );
  }

  /** 用户在别处改过第 1 章（切到了自己改的那一版） */
  function editedCh1(): ChapterMsg {
    return { ...ch1, content: '用户改过的正文', swipeId: 1, swipes: [...ch1.swipes, aiVersion('用户改过的正文', 'v2', 2)] };
  }

  /** 锁定第 1 章并发起重写，等到提交返回（服务端在写，轮询还没开始） */
  async function startRewrite(onDone: (msg: Message) => void = vi.fn()): Promise<ReturnType<typeof mount>> {
    saveIterChat('w1', { history: [], lockedIndex: 1 });
    const page = await mount([{ msg: ch1 }], onDone);
    await send(page.container, ITER_KEYWORD); // 关键词 = 确认按钮，直接走重写
    expect(localStorage.getItem(REWRITE_APPLY_KEY)).not.toBeNull(); // 已登记，重写在途
    return page;
  }

  it('关键词触发的章节重写在线完成：应用后清掉重写结果槽与登记键；切分区回来不再应用第二遍（onDone 只一次）', async () => {
    vi.useFakeTimers();
    fakeAppendSwipe();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => jsonResponse(init?.method === 'POST' ? { taskId: 't1' } : { status: 'done', text: REWRITE })),
    );
    saveIterChat('w1', { history: [], lockedIndex: 1 }); // 已锁定第 1 章
    const onDone = vi.fn();
    const first = await mount([{ msg: ch1 }], onDone);
    await send(first.container, ITER_KEYWORD); // 关键词 = 确认按钮，直接走重写
    expect(localStorage.getItem(REWRITE_APPLY_KEY)).not.toBeNull(); // 提交时登记
    await tickPoll();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(first.container.textContent).toContain('新版本已生成');
    expect(localStorage.getItem(REWRITE_RESULT_KEY)).toBeNull(); // 修复前：在线完成后没人清，残留
    expect(localStorage.getItem(REWRITE_APPLY_KEY)).toBeNull(); // 修复前：登记键永远不清
    await first.unmount();

    const onDone2 = vi.fn();
    const second = await mount([{ msg: ch1 }], onDone2); // 切分区回来
    expect(onDone2).not.toHaveBeenCalled(); // 修复前：读到残留结果 → 再 applyRewrite 一遍
    expect(second.container.textContent!.split('新版本已生成').length).toBe(2); // 恰好一次
    await second.unmount();
  });

  it('重写在途时切走去改这一章：旧实例不再应用；回来后基于改过的章节生成新版本，改动不丢', async () => {
    vi.useFakeTimers();
    fakeAppendSwipe();
    stubRewriteServer();
    const onDone1 = vi.fn();
    const first = await startRewrite(onDone1);
    await first.unmount(); // 切到正文分区改这一章

    const onDone2 = vi.fn();
    const second = await mount([{ msg: editedCh1() }], onDone2); // 回到大纲分区
    await tickPoll();

    expect(onDone1).not.toHaveBeenCalled(); // 修复前：已卸载的实例照常应用，还把人强行弹去「版本」分区
    expect(onDone2).toHaveBeenCalledTimes(1);
    expect(appendSwipe).toHaveBeenCalledTimes(1);
    expect(vi.mocked(appendSwipe).mock.calls[0]?.[0]).toMatchObject({ content: '用户改过的正文', swipeId: 1 }); // 修复前：拿发起时的旧章节生成
    expect(vi.mocked(patchMessage).mock.calls[0]?.[1].swipes).toHaveLength(3); // 用户改的那一版还在
    expect(second.container.textContent!.split('新版本已生成').length).toBe(2);
  });

  it('重写在途期间这一章被改了（页面没离开）：新版本基于最新的章节追加，不覆盖掉改动', async () => {
    vi.useFakeTimers();
    fakeAppendSwipe();
    stubRewriteServer();
    const onDone = vi.fn();
    const page = await startRewrite(onDone);
    await page.rerender([{ msg: editedCh1() }], onDone); // 父级传入最新的章节
    await tickPoll();

    expect(appendSwipe).toHaveBeenCalledTimes(1);
    expect(vi.mocked(appendSwipe).mock.calls[0]?.[0]).toMatchObject({ content: '用户改过的正文', swipeId: 1 }); // 修复前：拿发起时的旧章节生成
    expect(vi.mocked(patchMessage).mock.calls[0]?.[1].swipes).toHaveLength(3);
  });

  it('重写在途时切走、没回来：结果留在槽里不应用；回来时应用一次', async () => {
    vi.useFakeTimers();
    fakeAppendSwipe();
    stubRewriteServer();
    const onDone1 = vi.fn();
    const first = await startRewrite(onDone1);
    await first.unmount(); // 发完就切走
    await tickPoll(); // 链在后台跑完

    expect(appendSwipe).not.toHaveBeenCalled(); // 修复前：已卸载的实例照常写入章节
    expect(patchMessage).not.toHaveBeenCalled();
    expect(onDone1).not.toHaveBeenCalled();
    expect(localStorage.getItem(REWRITE_RESULT_KEY)).toBe(REWRITE); // 结果留着等下次挂载
    expect(localStorage.getItem(REWRITE_APPLY_KEY)).not.toBeNull();

    const onDone2 = vi.fn();
    const second = await mount([{ msg: ch1 }], onDone2); // 回来
    expect(onDone2).toHaveBeenCalledTimes(1);
    expect(appendSwipe).toHaveBeenCalledTimes(1);
    expect(second.container.textContent!.split('新版本已生成').length).toBe(2);
    expect(localStorage.getItem(REWRITE_RESULT_KEY)).toBeNull();
    expect(localStorage.getItem(REWRITE_APPLY_KEY)).toBeNull();
  });

  it('重写在途时页面被杀：回来续跑，完成后应用一次', async () => {
    vi.useFakeTimers();
    fakeAppendSwipe();
    stubRewriteServer();
    saveIterChat('w1', { history: [], lockedIndex: 1 });
    // 页面级重载后的现场：重写登记着，任务还在服务端跑，结果尚未落盘
    localStorage.setItem(REWRITE_APPLY_KEY, JSON.stringify({ brief: '', model: 'm1' }));
    localStorage.setItem('v3-bg-task-outline-rewrite-w1-1', 't1');

    const onDone = vi.fn();
    const page = await mount([{ msg: ch1 }], onDone);
    await tickPoll();

    expect(onDone).toHaveBeenCalledTimes(1); // 修复前：没人续跑，重写结果永远不会成为新版本
    expect(localStorage.getItem(REWRITE_APPLY_KEY)).toBeNull();
  });
});
