/**
 * 回收站测试（桌面端 RootPage → StudioTools → TaskCenter 与手机端 MobileBookshelf 共用同一组件）
 *
 * 覆盖「彻底删除」：二次确认 → DELETE 该快照 → 从列表移除；取消不发请求；失败保留条目并给人话提示。
 * api/client 的 apiFetch 模块级 mock；api/works.purgeTrashEntry 走真实实现（断言路径与方法）。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, apiFetch } from '../../../api/client';
import Trash from '../Trash';

vi.mock('../../../api/client', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../../api/client')>();
  return { ...mod, apiFetch: vi.fn() };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROW = { id: 'w1', snapshot: '1700000000000-abc', title: '旧书' };
const ENTRY_PATH = '/api/trash/w1/1700000000000-abc';

const roots: Root[] = [];

/** 挂载并展开回收站（details 的 toggle 触发列表拉取） */
async function openTrash(): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<Trash />);
  });
  const details = container.querySelector<HTMLDetailsElement>('details')!;
  await act(async () => {
    // open 本身会异步触发 toggle，重复派发会在删除之后又用旧列表刷新。
    const opened = new Promise<void>(resolve =>
      details.addEventListener('toggle', () => resolve(), {once:true}));
    details.open = true;
    await opened;
  });
  return container;
}

function purgeButton(container: HTMLElement): HTMLButtonElement {
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="trash-purge"]');
  if (!btn) throw new Error('missing trash-purge');
  return btn;
}

const deleteCalls = () => vi.mocked(apiFetch).mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'DELETE');

beforeEach(() => {
  vi.mocked(apiFetch).mockReset().mockResolvedValue([ROW] as never);
});

afterEach(async () => {
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('回收站「彻底删除」', () => {
  it('先弹二次确认（说明不可恢复）；确认后 DELETE 该快照并从列表移除', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const c = await openTrash();
    expect(c.textContent).toContain('旧书');
    expect(c.textContent).toContain('恢复作品'); // 原有恢复入口保留
    await act(async () => {
      purgeButton(c).click();
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0]![0]).toContain('旧书');
    expect(confirmSpy.mock.calls[0]![0]).toContain('无法恢复');
    expect(deleteCalls()).toEqual([[ENTRY_PATH, { method: 'DELETE' }]]);
    expect(c.textContent).not.toContain('旧书');
    expect(c.textContent).toContain('暂无已删除作品');
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('二次确认点取消：不发删除请求，条目保留', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const c = await openTrash();
    await act(async () => {
      purgeButton(c).click();
    });
    expect(deleteCalls()).toEqual([]);
    expect(c.textContent).toContain('旧书');
  });

  it('删除失败：条目保留，给人话提示', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(apiFetch).mockImplementation(async (path: string) => {
      if (path === ENTRY_PATH) throw new ApiError(500, '服务器开小差了');
      return [ROW] as never;
    });
    const c = await openTrash();
    await act(async () => {
      purgeButton(c).click();
    });
    expect(c.textContent).toContain('旧书');
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('服务器开小差了');
  });

  it('损坏的快照：标出原因、不提供恢复，仍可彻底删除', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const bad = { id: 'w2', snapshot: '1700000000001-def', title: '（快照已损坏，无法读取）', corrupt: true };
    vi.mocked(apiFetch).mockResolvedValue([ROW, bad] as never);
    const c = await openTrash();

    expect(c.textContent).toContain('快照已损坏，无法恢复');
    const restoreButtons = [...c.querySelectorAll('button')].filter((b) => b.textContent === '恢复作品');
    expect(restoreButtons).toHaveLength(1); // 只有好的那条能恢复
    expect(c.querySelectorAll('[data-testid="trash-purge"]')).toHaveLength(2);

    await act(async () => {
      c.querySelectorAll<HTMLButtonElement>('[data-testid="trash-purge"]')[1]!.click();
    });
    expect(deleteCalls()).toEqual([['/api/trash/w2/1700000000001-def', { method: 'DELETE' }]]);
    expect(c.textContent).toContain('旧书'); // 好快照还在
    expect(c.textContent).not.toContain('快照已损坏');
  });
});
