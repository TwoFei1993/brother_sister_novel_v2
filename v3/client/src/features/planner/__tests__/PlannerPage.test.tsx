/**
 * PlannerPage 接线回归：
 * - F4：挂载即对向导后台任务调 resume（站内离开再回来显示「生成中」，防重复提交）
 * - F5：建完书的跳转按设备走手机外壳 /m/work/:id 或桌面 /work/:id（此前固定 /work/:id）
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resume = vi.fn();
vi.mock('../../../hooks/useBgLlmTask', () => ({
  useBgLlmTask: vi.fn(() => ({ state: null, submit: vi.fn(), resume, clear: vi.fn() })),
}));

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
}));

const isMobileDevice = vi.fn(() => false);
vi.mock('../../../lib/device', () => ({ isMobileDevice: () => isMobileDevice() }));

vi.mock('../../../api/works', () => ({
  createWork: vi.fn(async () => ({ id: 'w-new' })),
}));
vi.mock('../../misc/wizard/importAll', () => ({
  importAllAssets: vi.fn(async () => ({ characterIds: [], worldbookIds: [] })),
}));
vi.mock('../../../api/library', () => ({ createItem: vi.fn() }));

import PlannerPage from '../PlannerPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSIONS_KEY = 'v3-planner-sessions-v1';

/** 预置一个已出策划案的会话（「一键开书」按钮可见） */
function seedProposalSession(): void {
  localStorage.setItem(
    SESSIONS_KEY,
    JSON.stringify({
      activeId: 's1',
      sessions: [
        {
          id: 's1',
          title: '测试',
          createdAt: 1,
          updatedAt: 1,
          turns: [{ role: 'user', text: '写一本兄妹小说' }],
          proposal: { title: '星辰之下', genre: '科幻', extracted: { characters: [], background: '', abilities: [], factions: [], conflict: '' } },
        },
      ],
    }),
  );
}

const roots: Root[] = [];
async function render(): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<PlannerPage />);
  });
  return container;
}

async function click(c: HTMLElement, testid: string): Promise<void> {
  await act(async () => {
    c.querySelector(`[data-testid="${testid}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  resume.mockReset();
  navigate.mockReset();
  isMobileDevice.mockReset();
  isMobileDevice.mockReturnValue(false);
  Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('PlannerPage', () => {
  it('F4：挂载即对向导后台任务调 resume', async () => {
    await render();
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('F5：桌面设备建完书跳 /work/:id', async () => {
    seedProposalSession();
    const c = await render();
    await click(c, 'proposal-import');
    await act(async () => {});
    expect(navigate).toHaveBeenCalledWith('/work/w-new');
  });

  it('F5：移动设备建完书跳手机外壳 /m/work/:id', async () => {
    isMobileDevice.mockReturnValue(true);
    seedProposalSession();
    const c = await render();
    await click(c, 'proposal-import');
    await act(async () => {});
    expect(navigate).toHaveBeenCalledWith('/m/work/w-new');
  });
});
