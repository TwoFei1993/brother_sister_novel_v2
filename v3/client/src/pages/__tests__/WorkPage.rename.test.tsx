/**
 * WorkPage 章节改名失败回滚（F8）：桌面端 onRename 先乐观 upsertLocal 再 PATCH，
 * PATCH 失败时本地标题必须回滚（此前无 try/catch——提示「改名失败」但标题已变，刷新后弹回）。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';
import { defaultNovelSettings, type Work } from '@shared/work';

import { patchMessage } from '../../api/works';
import { useGenerationStore } from '../../stores/generation';
import { useWorkStore } from '../../stores/work';

import WorkPage from '../WorkPage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 目录抽屉换成探针：直接暴露 onRename（改名 UI 的行内编辑不在本测试范围）
vi.mock('../../features/workbench/ChapterDrawer', () => ({
  default: ({ onRename }: { onRename: (index: number, title: string) => Promise<void> }) => (
    <button type="button" data-testid="rename-probe" onClick={() => void onRename(1, '新标题').catch(() => undefined)}>
      rename
    </button>
  ),
  scrollToChapter: vi.fn(),
}));

vi.mock('../../api/works', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  patchMessage: vi.fn(),
}));

const patchMock = vi.mocked(patchMessage);

function work(): Work {
  return {
    id: 'w1',
    revision: 1,
    title: '改名测试',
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
    viewPreference: 'b',
  };
}

function chapterMsg(): Message {
  const content = '第一章正文。';
  return {
    id: 'm1',
    role: 'assistant',
    name: '小说家',
    content,
    createdAt: 1,
    swipes: [aiVersion(content, 'v1', 1)],
    swipeId: 0,
    extra: {},
    chapter: { index: 1, title: '旧标题' },
  };
}

const roots: Root[] = [];

beforeEach(() => {
  localStorage.clear();
  patchMock.mockReset();
  // 路由进入触发 loadWork：作品与消息窗口按形状返回；其余页面级请求兜底空列表
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      const body = path.startsWith('/api/works/w1/messages') ? { messages: [chapterMsg()], hasMore: false } : path === '/api/works/w1' ? work() : [];
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  useGenerationStore.setState({ slots: {} });
  useWorkStore.setState({ work: work(), messages: [chapterMsg()], loading: false, loadError: false, hasMore: false });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  useGenerationStore.setState({ slots: {} });
  useWorkStore.setState({ work: null, messages: [] });
});

async function renderPage(): Promise<void> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/work/w1']}>
        <Routes>
          <Route path="/work/:id" element={<WorkPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await act(async () => {}); // flush loadWork（fetch stub 按形状返回作品与消息）
  const open = document.querySelector<HTMLButtonElement>('button[aria-label="章节目录"]');
  await act(async () => {
    open!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('WorkPage 章节改名（F8）', () => {
  it('PATCH 失败：本地标题回滚为旧值（抛错交给抽屉提示）', async () => {
    patchMock.mockRejectedValue(new Error('网络中断'));
    await renderPage();
    const probe = document.querySelector<HTMLButtonElement>('[data-testid="rename-probe"]')!;
    await act(async () => {
      probe.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {});
    expect(useWorkStore.getState().messages[0]!.chapter?.title).toBe('旧标题'); // 已回滚
    expect(patchMock).toHaveBeenCalledTimes(1);
  });

  it('PATCH 成功：本地标题保持新值', async () => {
    patchMock.mockResolvedValue({ ok: true });
    await renderPage();
    const probe = document.querySelector<HTMLButtonElement>('[data-testid="rename-probe"]')!;
    await act(async () => {
      probe.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {});
    expect(useWorkStore.getState().messages[0]!.chapter?.title).toBe('新标题');
  });
});
