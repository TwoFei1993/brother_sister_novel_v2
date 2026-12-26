/**
 * 对话类后台任务的轮询链：每个任务槽同一时刻只有一条链，链完成时只通知「当时挂载着的」宿主
 *
 * 根因：轮询链原先绑在组件实例上。切分区再切回，旧实例的链与新实例的链同时在跑、写同一个结果槽——
 * 旧链迟到时拿旧会话快照落盘（盖掉之后的对话轮次）、顺手清掉新任务的标记；提交请求在途时切走，
 * 新实例不知道有任务，回复到了也看不见。
 *
 * 真实 lib/llmTask + fake timers 跨过 3s 轮询间隔 + stub 全局 fetch。
 * 槽名只在本文件用：链的登记是模块级的，按槽隔离，不与组件测试共用。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { submitTask } from '../../../../../../lib/llmTask';
import { createOutlinePollChains, type OutlineChainHandlers } from '../outline-poll-chain';

const SLOT = 'chain-spec';
const TASK_KEY = `v3-bg-task-${SLOT}`;
const RESULT_KEY = `v3-bg-result-${SLOT}`;
const BODY = { source: 'minimax', model: 'm1', messages: [{ role: 'user' as const, content: '你好' }] };

/** 每个用例一个 taskId：服务端的任务 id 也是唯一的，同槽先后两个任务靠它区分 */
let seq = 0;
const nextTaskId = (): string => `spec-${++seq}`;

const jsonResponse = (body: unknown): Response => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

/** 提交返回 taskId；状态查询固定回 outcome */
function stubServer(outcome: { status: string; text?: string; error?: string }): ReturnType<typeof vi.fn> {
  const taskId = nextTaskId();
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    jsonResponse(init?.method === 'POST' ? { taskId } : outcome),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const polls = (fetchMock: ReturnType<typeof vi.fn>): unknown[][] => fetchMock.mock.calls.filter(([, init]) => init?.method !== 'POST');

function host(): OutlineChainHandlers & Record<'onReply' | 'onFail' | 'onSettled' | 'onPending', ReturnType<typeof vi.fn>> {
  return { onReply: vi.fn(), onFail: vi.fn(), onSettled: vi.fn(), onPending: vi.fn() };
}

/** 跨过一轮 3s 轮询（waitAndStore 的 setTimeout），并让 promise 链跑完 */
async function tickPoll(): Promise<void> {
  await vi.advanceTimersByTimeAsync(3000);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('轮询链：每个槽只有一条链，只通知当时挂载着的宿主', () => {
  it('切走再切回：后挂载的宿主接上同一条链，不再起第二条', async () => {
    vi.useFakeTimers();
    const fetchMock = stubServer({ status: 'done', text: 'R1' });
    await submitTask(SLOT, BODY);

    const first = createOutlinePollChains();
    const h1 = host();
    expect(first.resume(SLOT, h1)).toBe(true);
    first.dispose(); // 切到别的分区

    const second = createOutlinePollChains();
    const h2 = host();
    expect(second.resume(SLOT, h2)).toBe(true); // 接上在途的链
    await tickPoll();

    expect(polls(fetchMock)).toHaveLength(1); // 修复前：两个实例各起一条，轮询两拍
    expect(h2.onReply).toHaveBeenCalledWith('R1');
    expect(h2.onSettled).toHaveBeenCalledTimes(1);
    expect(h1.onReply).not.toHaveBeenCalled(); // 已卸载的实例不再写任何东西
    expect(localStorage.getItem(RESULT_KEY)).toBe('R1'); // 只写这一次；消费由宿主的应用逻辑负责（见组件测试）
  });

  it('严格模式双挂载（登记 → 卸载 → 重新登记）：同一条链只通知后一次登记的宿主', async () => {
    vi.useFakeTimers();
    const fetchMock = stubServer({ status: 'done', text: 'R1' });
    await submitTask(SLOT, BODY);

    const chain = createOutlinePollChains();
    const h1 = host();
    chain.resume(SLOT, h1);
    chain.dispose();
    chain.revive();
    const h2 = host();
    chain.resume(SLOT, h2);
    await tickPoll();

    expect(polls(fetchMock)).toHaveLength(1);
    expect(h2.onReply).toHaveBeenCalledWith('R1');
    expect(h1.onReply).not.toHaveBeenCalled();
  });

  it('切出期间完成、没回来：结果留在结果槽、任务键清掉，没有宿主收到回调', async () => {
    vi.useFakeTimers();
    stubServer({ status: 'done', text: 'R1' });
    await submitTask(SLOT, BODY);

    const first = createOutlinePollChains();
    const h1 = host();
    first.resume(SLOT, h1);
    first.dispose(); // 发完就切走
    await tickPoll(); // 链在后台跑完

    expect(localStorage.getItem(RESULT_KEY)).toBe('R1'); // 等下次挂载消费
    expect(localStorage.getItem(TASK_KEY)).toBeNull();
    expect(h1.onReply).not.toHaveBeenCalled();
  });

  it('提交请求在途时切走：旧实例提交完成后起的链，通知的是此刻挂载着的宿主', async () => {
    vi.useFakeTimers();
    const fetchMock = stubServer({ status: 'done', text: 'R1' });

    const first = createOutlinePollChains();
    first.dispose(); // 提交还没返回就切走

    const second = createOutlinePollChains();
    const h2 = host();
    second.resume(SLOT, h2); // 新实例挂载：此刻还没有任务，只是登记在这里
    expect(h2.onPending).not.toHaveBeenCalled();

    await submitTask(SLOT, BODY); // 旧实例的提交返回
    expect(first.resume(SLOT, host())).toBe(true); // 修复前：已卸载 → 不起链，回复永远没人取
    expect(h2.onPending).toHaveBeenCalledTimes(1); // 新实例得知「有链在途」→ 置 busy，不再往同一槽提交
    await tickPoll();

    expect(polls(fetchMock)).toHaveLength(1);
    expect(h2.onReply).toHaveBeenCalledWith('R1');
    expect(h2.onSettled).toHaveBeenCalledTimes(1);
  });

  it('链失败：任务键照常清掉，挂载中的宿主收到失败并结束', async () => {
    vi.useFakeTimers();
    stubServer({ status: 'failed', error: '模型报错' });
    await submitTask(SLOT, BODY);

    const chain = createOutlinePollChains();
    const h = host();
    chain.resume(SLOT, h);
    await tickPoll();

    expect(localStorage.getItem(TASK_KEY)).toBeNull();
    expect(h.onFail).toHaveBeenCalledTimes(1);
    expect(h.onReply).not.toHaveBeenCalled();
    expect(h.onSettled).toHaveBeenCalledTimes(1);
  });

  it('没有宿主时失败：最后卸载的那个宿主仍收到失败（等待中的用户轮必须撤掉）', async () => {
    vi.useFakeTimers();
    stubServer({ status: 'failed', error: '模型报错' });
    await submitTask(SLOT, BODY);

    const first = createOutlinePollChains();
    const h1 = host();
    first.resume(SLOT, h1);
    first.dispose(); // 切走
    await tickPoll(); // 链在后台失败

    expect(localStorage.getItem(TASK_KEY)).toBeNull();
    expect(h1.onFail).toHaveBeenCalledTimes(1);
  });
});
