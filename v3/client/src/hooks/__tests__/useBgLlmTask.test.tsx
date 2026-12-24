/**
 * useBgLlmTask 恢复轮询回归（F4 / F5）
 *
 * F4：
 * - resume 命中 failed / lost / expired：必须回调 onError（此前只 setState，用户看不到错误）
 * - 挂载即恢复：slot 有未完成任务 → 站内离开再回来直接显示「生成中」（不依赖各面板记得调 resume）
 * - 卸载后持续网络失败：不重试到 20 分钟超时（否则会清掉进行中任务的锚点，回页无法恢复）
 * F5：恢复链与提交链互斥——回页时恢复链的首个 GET 在途、面板忙碌守卫还没亮，此刻点提交不得
 *   出现两条链（旧链终态清掉新任务的锚点、onDone 被调两次）
 */
import { StrictMode, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBgLlmTask } from '../useBgLlmTask';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SLOT = 'unit-slot';
const SLOT_KEY = `v3-bg-llm-task-${SLOT}`;

function jsonRes(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

/** 「挂起拍」：请求发出后不立即响应，由测试调 release() 放行 */
const DEFERRED = Symbol('deferred');

/** 响应脚本（按请求先后依次消费）：{ http: n } 表示裸 HTTP 状态；否则是任务状态 payload。耗尽后恒 running */
type ScriptItem = { http: number } | Record<string, unknown> | typeof DEFERRED;
let script: ScriptItem[] = [];
const pending: Array<(r: Response) => void> = [];

/** 放行一个挂起中的请求 */
function release(payload: Record<string, unknown>): void {
  const next = pending.shift();
  if (next) next(jsonRes(payload));
}

let fetchCalls: string[] = [];

function stubApi(): void {
  script = [];
  pending.length = 0;
  fetchCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      fetchCalls.push(path);
      const item: ScriptItem = script.length > 0 ? script.shift()! : { status: 'running' };
      if (item === DEFERRED) return new Promise<Response>((resolve) => pending.push(resolve));
      const http = (item as { http?: unknown }).http;
      if (typeof http === 'number') return jsonRes({ error: 'boom' }, http);
      return jsonRes(item);
    }),
  );
}

const roots: Root[] = [];
let latest: ReturnType<typeof useBgLlmTask> | null = null;
const onDone = vi.fn();
const onError = vi.fn();

/** 不在挂载时调 resume 的面板（验证 hook 自身的挂载恢复） */
function ProbeBare(): null {
  latest = useBgLlmTask(SLOT, onDone, onError);
  return null;
}

async function render(node: ReactNode): Promise<void> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {}); // flush 首次 GET
}

/** 挂载（hook 自身的挂载恢复会先跑一次 resume） */
const mount = (): Promise<void> => render(<ProbeBare />);

/** 显式调 resume（PlannerPage / CharacterCard 的接线方式）：挂载时 slot 为空，挂载后才有任务 */
async function resumeExplicitly(): Promise<void> {
  localStorage.setItem(SLOT_KEY, 't1');
  await act(async () => {
    latest!.resume();
  });
}

async function tick(ms = 3000): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const submitBody = { source: 'openai', model: 'gpt-4o', messages: [{ role: 'user' as const, content: 'hi' }], label: '新任务' };

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  onDone.mockReset();
  onError.mockReset();
  stubApi();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('useBgLlmTask 恢复轮询（F4）', () => {
  it('resume 命中 failed：回调 onError 并清 slot', async () => {
    await mount();
    script = [{ status: 'failed', error: '上游超时' }];
    await resumeExplicitly();
    expect(onError).toHaveBeenCalledWith('上游超时');
    expect(latest!.state?.status).toBe('failed');
    expect(localStorage.getItem(SLOT_KEY)).toBeNull();
  });

  it('resume 命中 lost：回调 onError（server 文案）', async () => {
    await mount();
    script = [{ status: 'lost', error: '任务不存在' }];
    await resumeExplicitly();
    expect(onError).toHaveBeenCalledWith('任务不存在');
  });

  it('resume 命中 expired：回调 onError', async () => {
    await mount();
    script = [{ status: 'expired' }];
    await resumeExplicitly();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('resume 命中 running：续轮询到 done 回调 onDone', async () => {
    await mount();
    script = [{ status: 'running' }, { status: 'done', text: '结果' }];
    await resumeExplicitly();
    expect(latest!.state?.status).toBe('running');
    await tick();
    expect(onDone).toHaveBeenCalledWith('结果');
    expect(latest!.state?.status).toBe('done');
    expect(localStorage.getItem(SLOT_KEY)).toBeNull();
  });

  it('resume 首个 GET 网络失败：回滚乐观的「生成中」，不清 slot（下次可见时再试）', async () => {
    await mount();
    script = [{ http: 503 }];
    await resumeExplicitly();
    expect(latest!.state).toBeNull();
    expect(localStorage.getItem(SLOT_KEY)).toBe('t1');
    expect(onError).not.toHaveBeenCalled();
    // 下次 resume 照常能接上
    script = [{ status: 'done', text: '迟到' }];
    await resumeExplicitly();
    expect(onDone).toHaveBeenCalledWith('迟到');
  });

  it('挂载即恢复：面板没调 resume 也能显示「生成中」并续完', async () => {
    localStorage.setItem(SLOT_KEY, 't1');
    script = [{ status: 'running' }, { status: 'done', text: '回填' }];
    await mount();
    expect(latest!.state?.status).toBe('running'); // 不依赖各面板记得调 resume
    await tick();
    expect(onDone).toHaveBeenCalledWith('回填');
  });

  it('卸载后持续网络失败：不重试到超时、不清 slot（回页仍可恢复）', async () => {
    localStorage.setItem(SLOT_KEY, 't1');
    script = [{ status: 'running' }];
    await mount(); // 恢复 → running → 进入 poll
    expect(latest!.state?.status).toBe('running');
    // 卸载（离开页面），之后服务端一直 5xx
    await act(async () => {
      roots[0]!.unmount();
    });
    roots.length = 0;
    script = Array.from({ length: 1000 }, () => ({ http: 503 }));
    await tick(20 * 60 * 1000);
    expect(localStorage.getItem(SLOT_KEY)).toBe('t1'); // 锚点没被超时清理
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('useBgLlmTask 恢复链与提交链互斥（F5）', () => {
  it('回页时恢复链的 GET 在途：立刻显示「生成中」（面板忙碌守卫生效）', async () => {
    localStorage.setItem(SLOT_KEY, 't1');
    script = [DEFERRED];
    await mount();
    expect(latest!.state?.status).toBe('running');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('恢复链 GET 在途时点提交：旧链的结果不再回调、不清新任务的锚点；新任务只回调一次', async () => {
    localStorage.setItem(SLOT_KEY, 't1');
    script = [DEFERRED, { taskId: 't2' }, { status: 'done', text: '新结果' }];
    await mount();
    await act(async () => {
      await latest!.submit(submitBody);
    });
    expect(localStorage.getItem(SLOT_KEY)).toBe('t2');

    release({ status: 'done', text: '旧结果' }); // 旧任务的 GET 这才返回
    await act(async () => {});
    expect(onDone).not.toHaveBeenCalled(); // 旧链已被作废：不回调
    expect(localStorage.getItem(SLOT_KEY)).toBe('t2'); // 新任务的锚点没被旧链清掉

    await tick(); // 新链一拍
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith('新结果');
    expect(localStorage.getItem(SLOT_KEY)).toBeNull();
  });

  it('恢复链 GET 在途时点提交：旧链若以失败终态返回，同样不回调 onError', async () => {
    localStorage.setItem(SLOT_KEY, 't1');
    script = [DEFERRED, { taskId: 't2' }, { status: 'done', text: '新结果' }];
    await mount();
    await act(async () => {
      await latest!.submit(submitBody);
    });
    release({ status: 'failed', error: '旧任务失败' });
    await act(async () => {});
    expect(onError).not.toHaveBeenCalled();
    expect(localStorage.getItem(SLOT_KEY)).toBe('t2');
  });

  it('StrictMode 双挂载：只有一条恢复链（一个在途 GET），onDone 只调一次', async () => {
    localStorage.setItem(SLOT_KEY, 't1');
    script = [DEFERRED];
    await render(<StrictMode><ProbeBare /></StrictMode>);
    expect(fetchCalls.filter((p) => p === '/api/llm/tasks/t1')).toHaveLength(1);

    script = [{ status: 'done', text: '结果' }];
    release({ status: 'running' });
    await tick();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith('结果');
  });
});
