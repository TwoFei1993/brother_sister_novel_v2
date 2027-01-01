/**
 * 手机端「异步流程完成后往 store 写消息」的切书守卫（jsdom + createRoot，无 testing-library）
 *
 * useWorkStore.upsertLocal 是「按 id 找得到就替换、找不到就追加到末尾」：A 书的流程在途时用户
 * 返回书架打开了 B，A 迟到的写入（改名回滚 / 手改版本回滚 / 上架同步 / 润色完成回调）会把 A 的
 * 章节消息追加进 B 的消息流，之后还会被当成 B 的消息参与上下文组装。
 *
 * 四条守卫各一例，api 层模块级 mock，不触网。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultNovelSettings, type Work } from '@shared/work';

import { generateTextOnce } from '../../../api/llm';
import { patchMessage,savePolishCandidate } from '../../../api/works';
import {polishCandidate} from '@shared/hooks/novel-review';
import { useWorkStore } from '../../../stores/work';
import { buildChapterMessage } from '../../../hooks/generation-flow';
import VersionsPane from '../create/publish/WorkVersions';
import PublishPanel from '../create/publish/PublishPanel';
import { useTextActions, type TextProps } from '../create/panes/text/useTextActions';
import type { ChapterMsg, Gen } from '../create/panes/types';

vi.mock('../../../api/llm', () => ({ generateTextOnce: vi.fn() }));
vi.mock('../../../api/works', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../../api/works')>();
  return { ...orig, patchMessage: vi.fn(), savePolishCandidate:vi.fn(), upsertMessage: vi.fn() };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function work(id: string): Work {
  return {
    id,
    revision: 1,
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
  };
}

function chapter(workId: string): ChapterMsg {
  const m = buildChapterMessage({ content: `${workId} 第一章正文，雨夜的码头一片死寂。`, title: '雨夜', chapterIndex: 1, promptTokens: 0, generationMs: 0 });
  return { ...m, id: `${workId}-m1`, chapter: { index: 1, title: '雨夜' } };
}

function makeGen(): Gen {
  return {
    streaming: false,
    streamingWorkId: null,
    otherStreaming: false,
    buffer: '',
    thinkingBuffer: '',
    partialKept: false,
    error: null,
    clearError: vi.fn(),
    generateChapter: vi.fn(),
    continueFromPartial: vi.fn(async () => null),
    swipeRegenerate: vi.fn(async () => null),
    extendChapter: vi.fn(async () => null),
    runBatch: vi.fn(),
    runByOutline: vi.fn(),
    batch: null,
    progress: null,
    retried: false,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const roots: Root[] = [];

async function mount(element: React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(element);
  });
  return container;
}

/** 打开 A 书：store 与消息流都是 A 的 */
function openA(): { workA: Work; chA: ChapterMsg } {
  const workA = work('A');
  const chA = chapter('A');
  useWorkStore.setState({ work: workA, messages: [chA], loading: false, loadError: false });
  return { workA, chA };
}

/** 期间返回书架打开了 B：store 整个换成 B（同 MobileWork 的 loadWork 语义） */
function switchToB(): void {
  useWorkStore.setState({ work: work('B'), messages: [chapter('B')], loading: false, loadError: false });
}

const ids = (): string[] => useWorkStore.getState().messages.map((m) => m.id);

/** 直接把 useTextActions 挂在一个空宿主上（不渲染 TextPane 的 UI），拿它的动作闭包 */
function Host(props: TextProps & { expose: (a: ReturnType<typeof useTextActions>) => void }) {
  const { expose, ...rest } = props;
  expose(useTextActions(rest));
  return null;
}

beforeEach(() => {
  vi.mocked(patchMessage).mockReset();
  vi.mocked(generateTextOnce).mockReset();
  useWorkStore.getState().reset();
  localStorage.clear();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  useWorkStore.getState().reset();
});

describe('章节改名失败回滚（useTextActions.renameChapter）', () => {
  it('切到另一本书后 PATCH 失败：不把 A 的旧章节消息回插进 B', async () => {
    const { workA, chA } = openA();
    let actions!: ReturnType<typeof useTextActions>;
    await mount(
      <Host work={workA} chapters={[chA]} current={chA} gen={makeGen()} onPick={vi.fn()} onDone={vi.fn()} expose={(a) => (actions = a)} />,
    );
    const d = deferred<{ ok: boolean }>();
    vi.mocked(patchMessage).mockReturnValue(d.promise);
    const p = actions.renameChapter(chA.id, '新章名'); // 乐观更新已写进 A
    expect(useWorkStore.getState().messages[0]!.chapter?.title).toBe('新章名');
    switchToB();
    d.reject(new Error('网络中断'));
    await expect(p).rejects.toThrow('rename failed');
    expect(ids()).toEqual(['B-m1']); // 修复前：['B-m1', 'A-m1']
  });
});

describe('AI 润色完成（useTextActions.polishCurrent）', () => {
  const ORIGINAL = '雨夜的城市里，霓虹灯在湿漉漉的街面上碎成一片片光斑。林晚提着伞走过巷口，脚步在积水边缘停了停，回头看了一眼那扇还亮着灯的窗。';
  const POLISHED = '雨夜的城市中，霓虹灯光在湿漉漉的街面上碎成点点光斑。林晚撑着伞走过巷口，脚步在积水边缘停了停，回头望了一眼那扇还亮着灯的窗。';

  it('润色在途时切到另一本书：结果仍入库到原书，但不再把 updated 交给 onDone（宿主的书已不是它）', async () => {
    const { workA, chA } = openA();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let actions!: ReturnType<typeof useTextActions>;
    const onDone = vi.fn();
    const base={...chA,content:ORIGINAL,swipes:chA.swipes.map(v=>({...v,content:ORIGINAL}))};
    await mount(
      <Host work={workA} chapters={[base]} current={base} gen={makeGen()} onPick={vi.fn()} onDone={onDone} expose={(a) => (actions = a)} />,
    );
    const d = deferred<string>();
    vi.mocked(generateTextOnce).mockReturnValue(d.promise);
    vi.mocked(savePolishCandidate).mockResolvedValue(polishCandidate(base,POLISHED));
    const p = actions.polishCurrent();
    switchToB();
    d.resolve(POLISHED);
    await p;
    expect(vi.mocked(savePolishCandidate)).toHaveBeenCalledTimes(1); // 入库到原书不丢
    expect(onDone).not.toHaveBeenCalled(); // 修复前：onDone(A 的润色稿) → 宿主 upsertLocal → 追加进 B
  });
});

describe('手改版本持久化失败回滚（VersionsPane.forkManual）', () => {
  it('切到另一本书后 PATCH 失败：不把 A 的原章节消息回插进 B', async () => {
    const { workA, chA } = openA();
    const c = await mount(<VersionsPane work={workA} messages={[chA]} current={chA} gen={makeGen()} onPick={vi.fn()} onDone={vi.fn()} />);
    const d = deferred<{ ok: boolean }>();
    vi.mocked(patchMessage).mockReturnValue(d.promise);
    await act(async () => {
      c.querySelector<HTMLButtonElement>('[data-testid="mobile-fork-btn"]')!.click();
    });
    expect(useWorkStore.getState().messages[0]!.swipes).toHaveLength(2); // 乐观：手改副本已进 A
    switchToB();
    await act(async () => {
      d.reject(new Error('网络中断'));
      await Promise.resolve();
    });
    expect(ids()).toEqual(['B-m1']); // 修复前：['B-m1', 'A-m1']
  });
});

describe('上架更改保存（PublishPanel.save）', () => {
  it('保存途中切到另一本书：A 的上架状态不写进 B 的消息流', async () => {
    const { workA, chA } = openA();
    vi.mocked(patchMessage).mockResolvedValue({ ok: true });
    const c = await mount(<PublishPanel chapters={[chA]} onClose={vi.fn()} />);
    await act(async () => {
      c.querySelector<HTMLButtonElement>('[data-testid="publish-switch-1"]')!.click();
    });
    const d = deferred<{ ok: boolean }>();
    vi.mocked(patchMessage).mockReturnValue(d.promise);
    await act(async () => {
      c.querySelector<HTMLButtonElement>('[data-testid="publish-save-btn"]')!.click();
    });
    expect(vi.mocked(patchMessage)).toHaveBeenCalledTimes(1);
    switchToB();
    await act(async () => {
      d.resolve({ ok: true });
      await Promise.resolve();
    });
    expect(ids()).toEqual(['B-m1']); // 修复前：['B-m1', 'A-m1']（带 publishedVersionId 的 A 章节被追加进 B）
  });
});
