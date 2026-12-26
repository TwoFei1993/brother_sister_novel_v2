/**
 * lib/llmTask HTTP 层回归（F2）：
 * - 任务 GET 走 apiFetch：401 复用未授权处理（跳登录）并抛 ApiError；404/410 是 lost 终态的正常表达（转 payload 不抛）
 * - cancelTask 检查 r.ok（非 2xx 抛错，不再静默吞掉）
 * - waitAndStore 持续失败也按总时长退出（此前 catch → continue 跳过末尾超时检查会永久轮询）
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, setUnauthorizedHandler } from '../../api/client';

import { cancelTask, pollNovelProgress, waitAndStore } from '../llmTask';

function stub(status: number, body: unknown = {}): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })),
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  setUnauthorizedHandler(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('任务状态 GET（fetchJson）', () => {
  it('404：任务不存在 → 转 lost 终态 payload（不抛，交给轮询方走终态分支）', async () => {
    stub(404, { status: 'lost', error: '任务不存在或服务已重启——请重新提交' });
    await expect(pollNovelProgress('t1', 0)).resolves.toEqual({ status: 'lost', error: '任务不存在或服务已重启——请重新提交' });
  });

  it('410：同样转 lost（error 取 server 文案）', async () => {
    stub(410, { error: '任务已过期' });
    await expect(pollNovelProgress('t1', 0)).resolves.toMatchObject({ status: 'lost', error: '任务已过期' });
  });

  it('401：触发未授权处理并抛 ApiError(401)——不再是裸 Error 当普通抖动', async () => {
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    stub(401, { error: '未登录' });
    const p = pollNovelProgress('t1', 0);
    await expect(p).rejects.toMatchObject({ name: 'ApiError', status: 401, code: 'unauthorized' });
    expect(unauthorized).toHaveBeenCalledWith('/api/llm/tasks/t1?since=0');
  });

  it('5xx：抛 ApiError（轮询方按抖动重试）', async () => {
    stub(503, { error: 'unavailable' });
    await expect(pollNovelProgress('t1', 0)).rejects.toBeInstanceOf(ApiError);
  });

  it('2xx：原样返回 payload', async () => {
    stub(200, { status: 'running', progressLen: 3, progressText: '正文' });
    await expect(pollNovelProgress('t1', 0)).resolves.toMatchObject({ status: 'running', progressLen: 3 });
  });
});

describe('cancelTask', () => {
  it('2xx：正常 resolve', async () => {
    stub(200, { ok: true });
    await expect(cancelTask('t1')).resolves.toBeUndefined();
  });

  it('非 2xx：抛 ApiError（此前不检查 r.ok 静默吞掉）', async () => {
    stub(404, { status: 'lost' });
    await expect(cancelTask('t1')).rejects.toMatchObject({ status: 404 });
  });
});

describe('waitAndStore 总时长有界', () => {
  it('持续 5xx：20 分钟后按超时退出并清 pending（不再永久轮询）', async () => {
    vi.useFakeTimers();
    localStorage.setItem('v3-bg-task-slotA', 't1');
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls += 1;
        return new Response('boom', { status: 503 });
      }),
    );
    const p = waitAndStore('slotA');
    p.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000 + 10_000);
    await expect(p).rejects.toThrow('超时');
    expect(localStorage.getItem('v3-bg-task-slotA')).toBeNull();
    const at = calls;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toBe(at); // 已退出
  });
});

describe('waitAndStore 只动自己那个任务的槽', () => {
  it('槽里已换了新任务：旧任务的链不覆盖结果槽、不清掉新任务的标记（结果仍返回给调用方）', async () => {
    vi.useFakeTimers();
    localStorage.setItem('v3-bg-task-slotB', 'old');
    stub(200, { status: 'done', text: '旧任务的回复' });
    const p = waitAndStore('slotB');
    // 同一槽里已经是另一个任务（提交请求在途时切走，新旧两个实例先后提交）
    localStorage.setItem('v3-bg-task-slotB', 'new');
    await vi.advanceTimersByTimeAsync(3000);
    await expect(p).resolves.toBe('旧任务的回复');
    expect(localStorage.getItem('v3-bg-task-slotB')).toBe('new'); // 修复前：被旧链清掉
    expect(localStorage.getItem('v3-bg-result-slotB')).toBeNull(); // 修复前：被旧链写成旧回复
  });

  it('旧任务失败：同样不清新任务的标记', async () => {
    vi.useFakeTimers();
    localStorage.setItem('v3-bg-task-slotB', 'old');
    stub(200, { status: 'failed', error: '模型报错' });
    const p = waitAndStore('slotB');
    p.catch(() => undefined); // 拒绝发生在推进定时器时，断言在那之后才挂——先接住，免得成为未处理的拒绝
    localStorage.setItem('v3-bg-task-slotB', 'new');
    await vi.advanceTimersByTimeAsync(3000);
    await expect(p).rejects.toThrow('模型报错');
    expect(localStorage.getItem('v3-bg-task-slotB')).toBe('new');
  });
});
