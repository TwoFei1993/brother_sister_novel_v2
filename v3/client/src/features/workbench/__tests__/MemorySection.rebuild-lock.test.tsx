/**
 * 「重建记忆」进行中把记忆设置整块锁住：重建要几分钟到几十分钟，期间改的设置会在收尾同步时被冲掉
 * （用户以为已生效）。与重建无关的重面板不渲染；网络与设置 store 模块级 mock，不触网。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RebuildPlan } from '@shared/manuscript/policy';
import type { Work } from '@shared/work';

import { apiFetch } from '../../../api/client';
import { getWork } from '../../../api/works';
import MemorySection from '../MemorySection';

const prefs = vi.hoisted(() => ({ llmPrefs: { source: 'minimax', model: 'm1', temperature: 0.7, thinking: true } }));

vi.mock('../../../api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('../../../api/works', () => ({ updateWork: vi.fn(), getWork: vi.fn() }));
vi.mock('../../../stores/settings', () => ({
  useSettingsStore: Object.assign((sel: (s: typeof prefs) => unknown) => sel(prefs), { getState: () => prefs }),
}));
vi.mock('../serial/graph/KnowledgeInbox', () => ({ KnowledgeInbox: () => null }));
vi.mock('../serial/BookReport', () => ({ BookReport: () => null }));
vi.mock('../serial/PolicyEditor', () => ({ PolicyEditor: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const work = { id: 'w1', revision: 1, title: '书', settings: {}, stats: { chapterCount: 2 }, memoryHistory: [] } as unknown as Work;
const plan = (over: Partial<RebuildPlan> = {}): RebuildPlan =>
  ({ revision: 1, stamp: 's1', chapters: [1, 2], starts: [0], sizes: [1000, 1000], valid: 0, rebuilt: 0, resume: 0, invalidated: 0, ...over });

const roots: Root[] = [];
let container: HTMLElement;

async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<MemorySection work={work} onSaved={vi.fn()} />);
  });
}
const button = (text: string): HTMLButtonElement =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
const click = async (text: string): Promise<void> => {
  await act(async () => {
    button(text).click();
  });
};
const fieldset = (): HTMLFieldSetElement => container.querySelector('fieldset')!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('confirm', vi.fn(() => true));
});
afterEach(async () => {
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('重建进行中锁住记忆设置', () => {
  it('重建期间整块不可编辑、保存按钮不可用；重建结束后恢复', async () => {
    let release!: (v: RebuildPlan) => void;
    vi.mocked(apiFetch)
      .mockResolvedValueOnce(plan()) // 检查范围（免费）
      .mockImplementationOnce(() => new Promise<RebuildPlan>((resolve) => { release = resolve; })) // 第 1 章：挂在途
      .mockResolvedValueOnce(plan({ revision: 2, resume: 3 })); // 第 2 章
    vi.mocked(getWork).mockResolvedValueOnce({ ...work, revision: 3 } as Work);
    await render();
    expect(fieldset().disabled).toBe(false);

    await click('检查有效记忆与重建范围');
    await act(async () => {
      const select = container.querySelector<HTMLSelectElement>('select')!;
      select.value = '1'; // 从第 1 章开始
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('确认范围并重建');

    expect(apiFetch).toHaveBeenCalledTimes(2); // 检查 + 第 1 章（在途）
    expect(fieldset().disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[data-testid="memory-save"]')?.disabled).toBe(true);

    await act(async () => {
      release(plan({ revision: 2, resume: 2 }));
    });

    expect(container.querySelector('[role="status"]')?.textContent).toContain('重建完成');
    expect(fieldset().disabled).toBe(false);
  });
});
