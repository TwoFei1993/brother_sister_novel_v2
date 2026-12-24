/**
 * useNovelTask 生命周期回归（F1 / F2）——恢复相关的用例（F3 / F4 / F5）见 useNovelTask.recovery.test.tsx
 *
 * F1：本页 submitAndWait 提交的循环，卸载/切书后必须作废——
 *   - 提交 → 卸载 → 重挂：不得出现第二条并发循环（正文不重复）
 *   - 卸载时 poll 在途：poll 返回后被 cancelled 检查拦下，连回填 / 终态取回都不发
 *   - 回填 / 终态取回在途时切书：书级守卫（isCurrentWork）是唯一的防线，不得写进另一本书
 * F2：轮询循环有界——
 *   - 连续失败达上限 → 槽 fail（人话提示）并停止轮询
 *   - 总时长上限按进度里的 chapterTotal 放宽，超限 → 槽 fail
 *   - 401 → 复用 apiFetch 的未授权处理并停止轮询
 */
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { setUnauthorizedHandler } from '../../api/client';
import { getGenSlot } from '../../stores/generation';
import { useWorkStore } from '../../stores/work';

import { readAnchor } from '../novelTaskLoop';
import {
  DEFERRED,
  chapterMsg,
  donePayload,
  installNovelTaskBed,
  mountAndSubmit,
  mountHook,
  pollCalls,
  restubPoll,
  running,
  tick,
  unmount,
  workFixture,
  type Harness,
} from './novelTaskHarness';

let h: Harness;
installNovelTaskBed((x) => {
  h = x;
});

describe('F1：卸载 / 切书即作废当前循环', () => {
  it('提交 → 卸载 → 重挂：旧循环作废，只有一条循环在轮询，正文不重复', async () => {
    h.pollScript = [running(3, '第一章'), running(6, '第一章续写'), donePayload('m1')];
    h.storedMessages = [chapterMsg('m1', 1, '第一章续写')];
    const { root, outcome } = await mountAndSubmit();
    await tick(); // 拍 1：buffer=「第一章」，锚点已写 localStorage
    expect(getGenSlot('w1')?.buffer).toBe('第一章');
    expect(readAnchor('w1')).toEqual({ taskId: 't1', mode: 'chapter' }); // 锚点记 taskId 与任务类型
    expect(pollCalls(h)).toHaveLength(1);

    await unmount(root); // 离开书页
    await mountHook('w1'); // 回到本书：恢复 effect 从锚点重起一条
    await tick(); // 旧循环的 sleep 与新循环的 sleep 同时到点

    // 只有新循环发了一拍（since=0 重收）；旧循环若未作废会再发一拍（since=3）并把切片追加进 buffer
    expect(pollCalls(h)).toHaveLength(2);
    expect(pollCalls(h)[1]!.path).toBe('/api/llm/tasks/t1?since=0');
    expect(getGenSlot('w1')?.buffer).toBe('第一章续写'); // 恰好一次回流

    await tick(); // 终态
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1']);
    expect(readAnchor('w1')).toBeNull();
    // 原页面那次 submitAndWait 挂在旧循环上：卸载后静默退出（空 outcome），不伪造终态、不与新循环争写
    expect(outcome()).toEqual({ messages: [], stopped: false, failed: false });
  });

  it('卸载时 poll 在途（翻章拍）：poll 返回后被 cancelled 检查拦下，连回填请求都不发', async () => {
    h.pollScript = [running(3, '第一章', 0, 2), DEFERRED];
    h.storedMessages = [chapterMsg('m1', 1, '第一章')];
    const { root } = await mountAndSubmit();
    await tick(); // 拍 1
    await tick(); // 拍 2：请求已发出，响应挂起
    expect(h.pendingCount()).toBe(1);
    expect(pollCalls(h)).toHaveLength(2);

    await unmount(root); // 离开 /work/A
    useWorkStore.setState({ work: workFixture('w2'), messages: [] }); // 打开 /work/B

    // 放行翻章拍：旧书第 1 章已入库
    h.release(running(0, '', 1, 2, 2));
    await tick(0); // flush 微任务

    expect(useWorkStore.getState().messages).toEqual([]); // B 的列表里没混入 A 的章节
    expect(h.calls.filter((c) => c.path.startsWith('/api/works/w1/messages'))).toHaveLength(0); // 已取消：连回填请求都不发
    // 注：本例先被 cancelled 检查拦下，书级守卫没有真正触发——守卫由下方「在途」两条用例覆盖
  });

  it('卸载时 poll 在途（终态拍）：poll 返回后被 cancelled 检查拦下，不发终态取回', async () => {
    h.pollScript = [running(3, '第一章'), DEFERRED];
    h.storedMessages = [chapterMsg('m1', 1, '第一章')];
    const { root } = await mountAndSubmit();
    await tick();
    await tick(); // 终态拍请求挂起
    expect(h.pendingCount()).toBe(1);

    await unmount(root);
    useWorkStore.setState({ work: workFixture('w2'), messages: [] });
    h.release(donePayload('m1'));
    await tick(0);

    expect(useWorkStore.getState().messages).toEqual([]);
    expect(h.calls.filter((c) => c.path.startsWith('/api/works/w1/messages'))).toHaveLength(0);
  });

  it('回填请求在途时切书：书级守卫是唯一防线——另一本书的列表里不混入旧书章节', async () => {
    h.pollScript = [running(3, '第一章', 0, 2), running(0, '', 1, 2, 2)];
    h.storedMessages = [chapterMsg('m1', 1, '第一章')];
    const { root } = await mountAndSubmit();
    await tick(); // 拍 1
    h.holdMessages = true;
    await tick(); // 拍 2：翻章 → 回填请求已发出、响应挂起（此刻 poll 已返回，cancelled 检查已过）
    expect(h.pendingCount()).toBe(1);

    await unmount(root);
    useWorkStore.setState({ work: workFixture('w2'), messages: [] }); // 打开 /work/B
    h.release({ messages: h.storedMessages }); // 回填响应此刻才到
    await tick(0);

    expect(useWorkStore.getState().messages).toEqual([]); // 守卫拦下：A 的章节没进 B 的列表
  });

  it('终态取回在途时 store 先换书（路由 effect 的 cleanup 尚未执行）：书级守卫是唯一防线', async () => {
    h.pollScript = [running(3, '第一章'), donePayload('m1')];
    h.storedMessages = [chapterMsg('m1', 1, '第一章')];
    await mountAndSubmit();
    await tick(); // 拍 1
    h.holdMessages = true;
    await tick(); // 拍 2：终态 → 入库消息取回已发出、响应挂起（卸载时序下先被 cancelled 检查拦下，测不到守卫）
    expect(h.pendingCount()).toBe(1);

    // 切书的瞬间：work store 已装着 B，而作废循环的 effect cleanup 要到 commit 之后才执行
    useWorkStore.setState({ work: workFixture('w2'), messages: [] });
    h.release({ messages: h.storedMessages });
    await tick(0);

    expect(useWorkStore.getState().messages).toEqual([]); // 守卫拦下：A 的章节没进 B 的列表
  });

  it('仍在本书、未卸载时：翻章回填照常写入当前书（守卫不误伤正常路径）', async () => {
    h.pollScript = [running(3, '第一章', 0, 2), running(0, '', 1, 2, 2), running(5, '第二章', 1, 2, 2)];
    h.storedMessages = [chapterMsg('m1', 1, '第一章')];
    await mountAndSubmit();
    await tick();
    await tick(); // 翻章拍 → 回填
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1']);
  });
});

describe('F2：轮询循环有界', () => {
  it('连续轮询失败达上限：槽 fail（人话提示）并停止轮询', async () => {
    await mountAndSubmit();
    await tick(); // 拍 1 正常
    expect(getGenSlot('w1')?.streaming).toBe(true);
    // 之后服务端不可达
    h = restubPoll([{ http: 503, error: 'unavailable' }]);
    await tick(1500 * 20); // 连续 20 拍失败
    const slot = getGenSlot('w1')!;
    expect(slot.streaming).toBe(false);
    expect(slot.error?.message).toContain('任务进度');
    const pollsAtFail = pollCalls(h).length;
    await tick(1500 * 5);
    expect(pollCalls(h).length).toBe(pollsAtFail); // 不再轮询
    expect(readAnchor('w1')?.taskId).toBe('t1'); // 任务可能仍在后台跑：锚点保留供回页恢复
  });

  it('偶发抖动（未达上限）不误判：成功一拍后失败计数归零', async () => {
    await mountAndSubmit();
    await tick();
    // 失败 10 拍 → 恢复 1 拍 → 再失败 10 拍：累计 20 但不连续，不应判失败
    h = restubPoll([{ http: 503, error: 'unavailable' }]);
    await tick(1500 * 10);
    h = restubPoll([running(10, '正文')]);
    await tick();
    h = restubPoll([{ http: 503, error: 'unavailable' }]);
    await tick(1500 * 10);
    expect(getGenSlot('w1')?.streaming).toBe(true);
  });

  it('总时长上限：按进度里的 chapterTotal 放宽，超限槽 fail', async () => {
    h.pollScript = [running(10, '正文', 0, 2)];
    await mountAndSubmit();
    await tick(30 * 60 * 1000); // 2 章 → 上限 2×20+5+1=46 分钟；30 分钟不该超时
    expect(getGenSlot('w1')?.streaming).toBe(true);
    await tick(17 * 60 * 1000); // 累计 47 分钟 > 46
    const slot = getGenSlot('w1')!;
    expect(slot.streaming).toBe(false);
    expect(slot.error?.message).toContain('分钟');
  });

  it('拿不到 chapterTotal 时按提交章数计上限（提交 5 章 → 106 分钟内不超时）', async () => {
    h.pollScript = [{ status: 'running', progressLen: 10, progressText: '正文', phase: 'generating' }];
    await mountAndSubmit({ chapters: 5 });
    await tick(25 * 60 * 1000);
    expect(getGenSlot('w1')?.streaming).toBe(true);
  });

  it('401：触发未授权处理并停止轮询', async () => {
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);
    h = restubPoll([{ http: 401, error: '未登录' }]);
    await mountAndSubmit();
    await tick();
    expect(unauthorized).toHaveBeenCalled();
    expect(getGenSlot('w1')?.streaming).toBe(false);
    expect(getGenSlot('w1')?.error?.message).toContain('登录');
    const n = pollCalls(h).length;
    await tick(1500 * 3);
    expect(pollCalls(h).length).toBe(n);
  });
});
