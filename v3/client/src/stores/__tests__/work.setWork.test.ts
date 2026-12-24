/**
 * 作品对象写回的切书守卫：保存设置 / 记忆 / 绑定等异步流程完成时，用户已经切到别的书，
 * 结果不得进 store。修复前 setWork 无条件覆盖——store 变成「作品是 A、消息是 B」，
 * 此时在 B 页面点生成，新章节会写进 A 的消息流。API 层模块级 mock，不触网。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultNovelSettings, type Work } from '@shared/work';

import { useWorkStore } from '../work';

vi.mock('../../api/works', () => ({
  deleteMessage: vi.fn(),
  getWork: vi.fn(),
  listMessages: vi.fn(),
  patchMessage: vi.fn(),
}));

function book(id: string, revision = 1): Work {
  return {
    id,
    revision,
    title: `书 ${id}`,
    mode: 'novel',
    genre: 'hunhe',
    characterIds: [],
    worldbookIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: defaultNovelSettings,
    voiceMap: {},
    createdAt: 1,
    updatedAt: 1,
  } as unknown as Work;
}

beforeEach(() => useWorkStore.getState().reset());

describe('setWork 的切书守卫', () => {
  it('结果属于别的书：不写、返回 false，store 里还是当前这本', () => {
    useWorkStore.setState({ work: book('B') });
    expect(useWorkStore.getState().setWork(book('A', 2))).toBe(false);
    expect(useWorkStore.getState().work?.id).toBe('B');
  });

  it('同一本书：写回并返回 true', () => {
    useWorkStore.setState({ work: book('A') });
    expect(useWorkStore.getState().setWork(book('A', 2))).toBe(true);
    expect(useWorkStore.getState().work?.revision).toBe(2);
  });

  it('store 里还没有作品时照常写入', () => {
    expect(useWorkStore.getState().setWork(book('A'))).toBe(true);
    expect(useWorkStore.getState().work?.id).toBe('A');
  });
});
