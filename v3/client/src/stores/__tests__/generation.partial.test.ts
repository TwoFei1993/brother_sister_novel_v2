/**
 * dropKeptPartial：收回半成品但保留错误提示。
 * 「继续」以半成品为新一章的底稿，对「重写 / 加长已有章节被打断」是误导——调用方在任务结束后收回。
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { getGenSlot, useGenerationStore } from '../generation';

beforeEach(() => {
  useGenerationStore.setState({ slots: {} });
});

describe('dropKeptPartial', () => {
  it('停止后留下的半成品被收回，error（null=用户停止）原样保留', () => {
    const store = useGenerationStore.getState();
    store.start('w1', 'm1', '');
    store.appendChunk('w1', '写到一半');
    store.fail('w1', null, true);
    expect(getGenSlot('w1')?.partialKept).toBe(true);

    store.dropKeptPartial('w1');
    expect(getGenSlot('w1')?.partialKept).toBe(false);
    expect(getGenSlot('w1')?.error).toBeNull();
  });

  it('出错后收回半成品，失败原因仍然可见', () => {
    const store = useGenerationStore.getState();
    store.fail('w1', { code: 'LLM_NET', message: '网络中断' }, true);
    store.dropKeptPartial('w1');
    expect(getGenSlot('w1')?.partialKept).toBe(false);
    expect(getGenSlot('w1')?.error).toMatchObject({ code: 'LLM_NET' });
  });

  it('本来就没有半成品、或槽不存在：什么都不做', () => {
    const store = useGenerationStore.getState();
    store.start('w1', 'm1', '');
    store.finish('w1');
    store.dropKeptPartial('w1');
    expect(getGenSlot('w1')).toMatchObject({ partialKept: false, streaming: false });

    store.dropKeptPartial('no-such-book');
    expect(getGenSlot('no-such-book')).toBeUndefined();
  });
});
