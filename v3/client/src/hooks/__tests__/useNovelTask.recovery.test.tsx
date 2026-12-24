/**
 * useNovelTask 恢复路径回归（F3 提交在途 / F4 客户端判失败后恢复 / F5 重写任务不复活「继续」）；
 * 作废与有界（F1 / F2）见 useNovelTask.lifecycle.test.tsx
 */
import { act } from 'react';
import { describe, expect, it } from 'vitest';

import { getGenSlot, useGenerationStore } from '../../stores/generation';
import { useWorkStore } from '../../stores/work';

import { readAnchor } from '../novelTaskLoop';
import {
  cancelCalls, chapterMsg, donePayload, installNovelTaskBed, latest, mountAndSubmit, mountHook, pollCalls,
  restubPoll, running, submitCalls, switchHook, tick, unmount, unmountAll, workFixture, type Harness, type ScriptItem,
} from './novelTaskHarness';

let h: Harness;
installNovelTaskBed((x) => { h = x; });

/** 连败到上限：t1 轮询先回一拍正文，之后服务端持续 5xx → 槽 fail(LLM_NET, partialKept=true) */
async function failByUnreachable(): Promise<void> {
  await mountAndSubmit();
  await tick(); // 先收到一段正文（半成品）
  expect(getGenSlot('w1')?.buffer).not.toBe('');
  h = restubPoll([{ http: 503, error: 'unavailable' }]);
  await tick(1500 * 20); // 连续 20 拍失败
  const slot = getGenSlot('w1')!;
  expect(slot.error?.code).toBe('LLM_NET');
  expect(slot.partialKept).toBe(true);
}

describe('F3：提交请求在途时卸载 / 切书（POST 返回后不得起孤儿循环）', () => {
  it('POST 在途时卸载：返回后零轮询（不重挂时没有孤儿循环），锚点保留供回页恢复', async () => {
    h.holdSubmit = true;
    const { root, outcome } = await mountAndSubmit();
    expect(submitCalls(h)).toBe(1);
    expect(getGenSlot('w1')?.streaming).toBe(true);

    await unmount(root); // POST 还没返回就离开书页
    h.releaseSubmit();
    await tick(1500 * 3);

    expect(pollCalls(h)).toHaveLength(0); // 卸载后不再起循环
    expect(readAnchor('w1')?.taskId).toBe('t1'); // 任务在服务端继续跑：恢复锚点保留
    expect(outcome()).toEqual({ messages: [], stopped: false, failed: false }); // 静默放弃，不伪造终态
  });

  it('POST 在途时卸载 → 返回 → 回页：恢复 effect 接管，只有一条循环、正文不重复', async () => {
    h.pollScript = [running(3, '第一章'), running(6, '第一章续写'), donePayload('m1')];
    h.storedMessages = [chapterMsg('m1', 1, '第一章续写')];
    h.holdSubmit = true;
    const { root, outcome } = await mountAndSubmit();

    await unmount(root);
    h.releaseSubmit();
    await tick(0); // flush：POST 已返回
    await mountHook('w1'); // 回页：锚点已在，恢复 effect 起一条
    await tick();

    // 孤儿循环若未被拦下会与新循环各发一拍（since=0），切片被追加两次
    expect(pollCalls(h)).toHaveLength(1);
    expect(getGenSlot('w1')?.buffer).toBe('第一章');
    expect(getGenSlot('w1')?.taskId).toBe('t1');
    expect(outcome()).toEqual({ messages: [], stopped: false, failed: false });

    await tick(); // 第二拍：增量追加（恢复循环从头重收，脚本三拍到终态）
    expect(pollCalls(h)).toHaveLength(2);
    expect(getGenSlot('w1')?.buffer).toBe('第一章第一章续写'); // 恰好一次追加
    await tick(); // 终态
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1']);
    expect(readAnchor('w1')).toBeNull();
  });

  it('POST 在途时卸载并立刻回页（锚点尚未出现）：POST 返回后回页的实例接手，停止按钮可用', async () => {
    h.holdSubmit = true;
    const { root } = await mountAndSubmit();

    await unmount(root);
    await mountHook('w1'); // 回页早于 POST 返回：此刻没有锚点，恢复 effect 无事可做
    expect(pollCalls(h)).toHaveLength(0);
    h.releaseSubmit();
    await tick();

    expect(pollCalls(h)).toHaveLength(1); // 回页实例已接手（而非旧实例的孤儿循环）
    expect(getGenSlot('w1')?.buffer).toBe('正文');
    act(() => {
      latest!.stop();
    });
    expect(cancelCalls(h)).toEqual(['t1']); // 停止按钮作用于当前实例持有的循环
    expect(getGenSlot('w1')).toMatchObject({ streaming: false, error: null, partialKept: true });
  });

  it('POST 在途时切书：返回后不覆盖新书的循环，stop() 停的是新书；切回后旧书的循环不成永久孤儿', async () => {
    h.holdSubmit = true;
    const { root } = await mountAndSubmit(); // A 书提交在途
    // B 书已有任务在跑（锚点由书架批量写入——纯 taskId 旧格式）
    localStorage.setItem('novel-gen-w2', 't2');
    h.scripts.t2 = [running(5, 'B书正文')];
    await switchHook(root, 'w2'); // 同一实例切到 B：恢复 effect 起一条轮询 t2
    useWorkStore.setState({ work: workFixture('w2'), messages: [] });

    h.releaseSubmit(); // A 的 POST 此时才返回
    await tick();

    expect(pollCalls(h, 't1')).toHaveLength(0); // A 没有起孤儿循环
    expect(pollCalls(h, 't2')).toHaveLength(1);
    expect(getGenSlot('w2')?.buffer).toBe('B书正文');
    expect(readAnchor('w1')?.taskId).toBe('t1'); // A 的锚点保留，切回时接管

    act(() => {
      latest!.stop();
    });
    expect(cancelCalls(h)).toEqual(['t2']); // 停的是当前打开的 B

    // 切回 A：cleanup 作废的是当前循环（B）；B 的循环不得成为无人认领的孤儿
    useWorkStore.setState({ work: workFixture('w1'), messages: [] });
    await switchHook(root, 'w1');
    await tick();
    expect(pollCalls(h, 't1')).toHaveLength(1); // A 由恢复 effect 接管
    expect(pollCalls(h, 't2')).toHaveLength(1); // B 的循环已随切书作废
  });

  it('终态只清指向本任务的锚点：期间锚点已被别的任务改写时不动它', async () => {
    localStorage.setItem('novel-gen-w1', 't1');
    useGenerationStore.getState().start('w1', '', '');
    h = restubPoll([running(3, '正文'), donePayload()]);
    await mountHook('w1');
    await tick(); // 恢复循环第一拍
    // 期间别的任务（如书架批量对话框）改写了本书的锚点
    localStorage.setItem('novel-gen-w1', JSON.stringify({ taskId: 't9', mode: 'chapter' }));
    await tick(); // t1 终态
    expect(readAnchor('w1')?.taskId).toBe('t9'); // 新任务的锚点不被旧循环的终态顺手清掉
  });
});

describe('F4：客户端判失败后任务在服务端继续——回页恢复必须收束槽', () => {
  it('连败到上限 → 卸载重挂 → 任务已 done：槽收束，不再挂着「服务不可达」与「继续」', async () => {
    await failByUnreachable();
    // 网络恢复：任务其实在服务端早已跑完
    h = restubPoll([donePayload('m1')]);
    h.storedMessages = [chapterMsg('m1', 1, '完整的一章')];
    await unmountAll();
    await mountHook('w1');
    await tick();

    expect(getGenSlot('w1')).toMatchObject({ streaming: false, error: null, partialKept: false, buffer: '' });
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1']); // 入库章已同步
    expect(readAnchor('w1')).toBeNull();
  });

  it('连败到上限 → 重挂 → 任务仍在跑：接管并从头重收，首拍整体替换不与旧半成品拼接', async () => {
    await failByUnreachable();
    h = restubPoll([running(14, '正文后半段续完')]); // since=0 → 当前章全文
    await unmountAll();
    await mountHook('w1');
    // 接管：回到流式、错误清掉；已收到的半成品暂留（任务真失败时仍可供「继续」）
    expect(getGenSlot('w1')).toMatchObject({ streaming: true, error: null, buffer: '正文', taskId: 't1' });
    await tick();
    expect(getGenSlot('w1')?.buffer).toBe('正文后半段续完'); // 替换，而不是「正文正文后半段续完」
    expect(getGenSlot('w1')?.streaming).toBe(true);
  });

  it('连败到上限 → 重挂 → 任务 failed：错误换成服务端原因，半成品仍可供「继续」', async () => {
    await failByUnreachable();
    h = restubPoll([{ status: 'failed', error: '第 1 章生成失败：上游超时', resultMessageIds: [] }]);
    await unmountAll();
    await mountHook('w1');
    await tick();

    expect(getGenSlot('w1')?.error).toMatchObject({ code: 'LLM_FAILED', message: '第 1 章生成失败：上游超时' });
    expect(getGenSlot('w1')).toMatchObject({ partialKept: true, buffer: '正文' });
    expect(readAnchor('w1')).toBeNull();
  });

  it('切书回来恰逢任务 failed：上一会话收到的半成品不丢（接管时不清空 buffer）', async () => {
    h.pollScript = [running(4, '写到一半')];
    const { root } = await mountAndSubmit();
    await tick();
    expect(getGenSlot('w1')?.buffer).toBe('写到一半');
    await unmount(root); // 切书期间任务在服务端失败
    h = restubPoll([{ status: 'failed', error: '第 1 章生成失败：上游超时', resultMessageIds: [] }]);
    await mountHook('w1');
    await tick();

    expect(getGenSlot('w1')?.error).toMatchObject({ code: 'LLM_FAILED' });
    expect(getGenSlot('w1')).toMatchObject({ partialKept: true, buffer: '写到一半' });
  });

  it('对照：用户点停止后重挂，终态 done 后半成品原样保留（「继续」可用）', async () => {
    h.pollScript = [running(3, '写到'), donePayload()];
    const { root } = await mountAndSubmit();
    await tick();
    act(() => {
      latest!.stop();
    });
    expect(getGenSlot('w1')).toMatchObject({ error: null, partialKept: true, buffer: '写到', streaming: false });

    await unmount(root);
    h = restubPoll([donePayload()]);
    await mountHook('w1');
    await tick(); // 终态：不接管，槽不动

    expect(getGenSlot('w1')).toMatchObject({ error: null, partialKept: true, buffer: '写到', streaming: false });
    expect(readAnchor('w1')).toBeNull();
  });
});

describe('F5：针对已有章节的任务（重写 / 加长）恢复后不复活「继续」', () => {
  const swipeInput = { work: workFixture('w1'), mode: 'swipe' as const, directive: '重写第一章', targetId: 'm-target' };
  const failedPayload: ScriptItem = { status: 'failed', error: '服务重启中断', resultMessageIds: [] };

  /** 提交一个任务、回流一拍、卸载——模拟「进行中离开书页」 */
  async function submitThenLeave(mode: 'swipe' | 'chapter'): Promise<void> {
    h.pollScript = [running(5, '重写稿开头')];
    const root = await mountHook('w1');
    act(() => {
      void latest!.submitAndWait(mode === 'swipe' ? swipeInput : { work: workFixture('w1'), mode, directive: '写第一章' });
    });
    await tick();
    expect(getGenSlot('w1')?.buffer).toBe('重写稿开头');
    expect(readAnchor('w1')?.taskId).toBe('t1');
    await unmount(root);
  }

  it('提交时锚点记下 mode 与 targetId', async () => {
    await mountHook('w1');
    act(() => {
      void latest!.submitAndWait(swipeInput);
    });
    await tick(0); // flush 提交请求
    expect(readAnchor('w1')).toEqual({ taskId: 't1', mode: 'swipe', targetId: 'm-target' });
  });

  it('重写进行中卸载 → 重挂 → 恢复循环重收后任务 failed：不保留半成品', async () => {
    await submitThenLeave('swipe');
    h = restubPoll([running(5, '重写稿开头'), failedPayload]);
    await mountHook('w1');
    await tick(); // 恢复循环重收：重写稿又回流
    expect(getGenSlot('w1')?.buffer).toBe('重写稿开头');
    await tick(); // failed
    expect(getGenSlot('w1')?.error).toMatchObject({ code: 'LLM_FAILED', message: '服务重启中断' });
    expect(getGenSlot('w1')?.partialKept).toBe(false); // 「继续」会把重写稿续成与原章重复的一章
  });

  it('对照：写新一章（mode=chapter）同路径下半成品仍保留', async () => {
    await submitThenLeave('chapter');
    h = restubPoll([running(5, '重写稿开头'), failedPayload]);
    await mountHook('w1');
    await tick();
    await tick();
    expect(getGenSlot('w1')?.error).toMatchObject({ code: 'LLM_FAILED' });
    expect(getGenSlot('w1')?.partialKept).toBe(true);
  });

  it('旧锚点格式（纯 taskId，书架批量 / 旧版本写入）：读不出 mode，按「写新一章」的原规则保留半成品', async () => {
    localStorage.setItem('novel-gen-w1', 't1');
    useGenerationStore.getState().start('w1', 'old', '旧会话的半成品');
    useGenerationStore.getState().fail('w1', { code: 'LLM_NET', message: '不可达' }, true); // 客户端判失败的槽
    h = restubPoll([failedPayload]);
    await mountHook('w1');
    await tick();
    expect(getGenSlot('w1')?.error).toMatchObject({ code: 'LLM_FAILED' });
    expect(getGenSlot('w1')).toMatchObject({ partialKept: true, buffer: '旧会话的半成品' });
  });

  it('重写被停止后切页再回来：即便槽里留着 partialKept 也收回（不复活「继续」）', async () => {
    h.pollScript = [running(3, '重写稿')];
    const root = await mountHook('w1');
    act(() => {
      void latest!.submitAndWait(swipeInput);
    });
    await tick();
    act(() => {
      latest!.stop();
    });
    // 模拟旧实例 / 旧版本留下的槽：停止重写后半成品仍被标记保留
    useGenerationStore.setState((s) => ({ slots: { ...s.slots, w1: { ...s.slots.w1!, partialKept: true } } }));
    await unmount(root);

    h = restubPoll([donePayload()]);
    await mountHook('w1');
    await tick();

    expect(getGenSlot('w1')).toMatchObject({ error: null, partialKept: false, buffer: '重写稿', streaming: false });
  });

  it('重写途中客户端判不可达：失败态本身就不保留半成品', async () => {
    h.pollScript = [running(5, '重写稿开头')];
    await mountHook('w1');
    act(() => {
      void latest!.submitAndWait(swipeInput);
    });
    await tick();
    h = restubPoll([{ http: 503, error: 'unavailable' }]);
    await tick(1500 * 20);
    expect(getGenSlot('w1')?.error?.code).toBe('LLM_NET');
    expect(getGenSlot('w1')?.partialKept).toBe(false);
  });
});
