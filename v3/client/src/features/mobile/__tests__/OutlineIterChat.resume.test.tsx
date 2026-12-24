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

import { appendSwipe } from '../../../hooks/generation-flow';
import { ITER_KEYWORD, loadIterChat, saveIterChat } from '../../planner/iter-llm';
import type { Work } from '@shared/work';

import OutlineIterChat from '../create/plan/OutlineIterChat';
import type { ChapterMsg } from '../create/panes/types';

const prefs = vi.hoisted(() => ({ llmPrefs: { source: 'minimax', model: 'm1', temperature: 0.7, thinking: true } }));

vi.mock('../../../api/llm', () => ({ generateTextOnce: vi.fn() }));
vi.mock('../../../api/works', () => ({ patchMessage: vi.fn() }));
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

async function mount(chapters: readonly { msg: ChapterMsg }[] = [], onDone: (msg: Message) => void = vi.fn()): Promise<{ container: HTMLElement; unmount: () => Promise<void> }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<OutlineIterChat work={work} chapters={chapters} onDone={onDone} />);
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
  const input = container.querySelector<HTMLInputElement>('[data-testid="iter-input"]');
  if (!input) throw new Error('missing iter-input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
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

    // 模拟页面级重载：卸载并丢弃旧页面的定时器（WebView 被杀后旧轮询链不复存在）
    await first.unmount();
    vi.clearAllTimers();
    expect(localStorage.getItem(RESULT_KEY)).toBeNull(); // 结果尚未落盘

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
});
