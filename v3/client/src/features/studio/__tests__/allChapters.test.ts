/**
 * loadFullBook：并发调用共用同一次加载。连点「上架」时，第二次调用原先会撞上「上一页还在加载」
 * 而原地返回，被当成「没有进展」——弹「尚未加载完整目录」的误报。API 层模块级 mock，不触网。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';
import { defaultNovelSettings, type Work } from '@shared/work';

import { listMessages } from '../../../api/works';
import { useWorkStore } from '../../../stores/work';
import { loadFullBook } from '../allChapters';

vi.mock('../../../api/works', () => ({
  deleteMessage: vi.fn(),
  getWork: vi.fn(),
  listMessages: vi.fn(),
  patchMessage: vi.fn(),
}));

const listMessagesMock = vi.mocked(listMessages);
const work = {
  id: 'A',
  revision: 1,
  title: '书 A',
  mode: 'novel',
  genre: 'hunhe',
  settings: defaultNovelSettings,
  voiceMap: {},
  createdAt: 1,
  updatedAt: 1,
} as unknown as Work;

function msg(id: string): Message {
  return { id, role: 'assistant', name: '小说家', content: `${id} 正文`, createdAt: Number(id.slice(1)), swipes: [aiVersion('x', 'v1', 1)], swipeId: 0, extra: {} };
}

const alert = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('alert', alert);
  useWorkStore.setState({ work, messages: [msg('m3')], hasMore: true, loadingOlder: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('loadFullBook', () => {
  it('连点两次：共用同一次加载，两次都返回 true，不弹误报', async () => {
    // 翻页响应要晚于「第二次调用」到达，才复现得出连点：瞬间返回的话两次调用恰好错开
    listMessagesMock.mockImplementationOnce(
      () => new Promise((resolve) => { setTimeout(() => resolve({ messages: [msg('m1'), msg('m2')], hasMore: false }), 10); }),
    );

    const results = await Promise.all([loadFullBook('A'), loadFullBook('A')]);

    expect(results).toEqual([true, true]);
    expect(listMessagesMock).toHaveBeenCalledTimes(1);
    expect(alert).not.toHaveBeenCalled();
    expect(useWorkStore.getState().messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('确实没有进展时照常报告失败', async () => {
    listMessagesMock.mockResolvedValueOnce({ messages: [msg('m3')], hasMore: true }); // 重复返回同一页

    expect(await loadFullBook('A')).toBe(false);
    expect(alert).toHaveBeenCalledWith('尚未加载完整目录，请稍后重试');
  });

  it('加载途中切了书：返回 false，不再继续翻页', async () => {
    let release!: (v: { messages: Message[]; hasMore?: boolean }) => void;
    listMessagesMock.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const pending = loadFullBook('A');
    useWorkStore.setState({ work: { ...work, id: 'B' }, messages: [msg('b1')], hasMore: true });
    release({ messages: [msg('m1')], hasMore: true });

    expect(await pending).toBe(false);
    expect(listMessagesMock).toHaveBeenCalledTimes(1);
  });
});
