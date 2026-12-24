/**
 * CharacterCard 回归：后台任务恢复接线（F4）+ 角色名输入不再每键 PATCH（F11）
 * + 删除角色用函数式 patch（排队轮到时基于最新 project，不覆盖排队中别的改动）
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDuanjuProject, type DuanjuCharacter, type DuanjuProject } from '@shared/duanju';

import { getDuanjuProject, patchDuanju } from '../../../../api/duanju';
import { useDuanjuStore, type DuanjuPatchFields } from '../../store';
import { character } from '../../lab/__tests__/helpers';

const resumes: Record<string, ReturnType<typeof vi.fn>> = {};
const submits: Record<string, ReturnType<typeof vi.fn>> = {};
vi.mock('../../../../hooks/useBgLlmTask', () => ({
  useBgLlmTask: vi.fn((slot: string) => {
    resumes[slot] ??= vi.fn();
    submits[slot] ??= vi.fn();
    return { state: null, submit: submits[slot], resume: resumes[slot], clear: vi.fn() };
  }),
}));
vi.mock('../../../../api/duanju', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../../../api/duanju')>();
  return { ...orig, patchDuanju: vi.fn(), getDuanjuProject: vi.fn() };
});

import CharacterCard from '../CharacterCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WORK_ID = 'w-cc';

/** store 自带的串行 patch（下面 beforeEach 会用 mock 覆盖 store.patch；函数式用例需要真实队列） */
const realPatch = useDuanjuStore.getState().patch;

function projectWith(c: DuanjuCharacter): DuanjuProject {
  return { ...newDuanjuProject({ targetEpisodes: 3, style: '动漫风', protagonists: '' }, 1), characters: [c] };
}

const roots: Root[] = [];
const patchMock = vi.fn<(workId: string, fields: DuanjuPatchFields) => Promise<boolean>>();

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function render(c: DuanjuCharacter = character): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<CharacterCard workId={WORK_ID} character={c} />);
  });
  return container;
}

/** 用 native setter 绕过 React 的 value tracker 模拟真实击键 */
async function typeInto(input: HTMLElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function blur(input: HTMLElement): Promise<void> {
  await act(async () => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

/** 解析 patch 收到的 fields（对象或函数）里本角色的名字 */
function nameSubmitted(call: unknown[]): string | undefined {
  const fields = call[1] as DuanjuPatchFields;
  const resolved = typeof fields === 'function' ? fields(useDuanjuStore.getState().project!) : fields;
  return resolved.characters?.find((c) => c.id === character.id)?.name;
}

function nameInput(c: HTMLElement): HTMLInputElement {
  return c.querySelector<HTMLInputElement>('input[aria-label="角色名"]')!;
}

beforeEach(() => {
  localStorage.clear();
  for (const k of Object.keys(resumes)) delete resumes[k];
  for (const k of Object.keys(submits)) delete submits[k];
  patchMock.mockReset();
  patchMock.mockResolvedValue(true);
  useDuanjuStore.setState({ project: projectWith(character), patch: patchMock, saving: false, conflict: false, saveError: null, loading: false, loadError: false });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
  useDuanjuStore.getState().reset();
});

describe('CharacterCard 后台任务恢复接线（F4）', () => {
  it('挂载即对三个后台任务（档案 / 资产卡 / 服装库）各调一次 resume', async () => {
    await render();
    expect(resumes[`char-profile-${WORK_ID}-${character.id}`]).toHaveBeenCalledTimes(1);
    expect(resumes[`char-assetcard-${WORK_ID}-${character.id}`]).toHaveBeenCalledTimes(1);
    expect(resumes[`char-outfit-${WORK_ID}-${character.id}`]).toHaveBeenCalledTimes(1);
  });
});

describe('CharacterCard 角色名输入（F11）', () => {
  it('连续击键：每键不触发 PATCH；停止输入 600ms 后只提交一次（最终值）', async () => {
    vi.useFakeTimers();
    const c = await render();
    const input = nameInput(c);
    for (const v of ['林', '林晚', '林晚晴']) await typeInto(input, v);
    expect(patchMock).not.toHaveBeenCalled(); // 此前受控输入每键直接 save → 三个 PATCH 同一 revision
    expect(input.value).toBe('林晚晴'); // 输入框跟手（不受响应前重置影响）
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect(nameSubmitted(patchMock.mock.calls[0])).toBe('林晚晴');
  });

  it('失焦：立即提交并取消待定的防抖（不重复提交）', async () => {
    vi.useFakeTimers();
    const c = await render();
    const input = nameInput(c);
    await typeInto(input, '新名字');
    await blur(input);
    expect(patchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(patchMock).toHaveBeenCalledTimes(1); // 防抖已被 blur 取消
    expect(nameSubmitted(patchMock.mock.calls[0])).toBe('新名字');
  });

  it('没改动（失焦时值未变）：不提交', async () => {
    const c = await render();
    await blur(nameInput(c));
    expect(patchMock).not.toHaveBeenCalled();
  });

  it('提交失败：输入框回滚为 store 里的旧名（store 未被改动）', async () => {
    vi.useFakeTimers();
    patchMock.mockResolvedValue(false);
    const c = await render();
    const input = nameInput(c);
    await typeInto(input, '会被丢弃的名字');
    await blur(input);
    expect(patchMock).toHaveBeenCalledTimes(1);
    // save 走 patch（mock 返回 false，store 的 project 未动）→ 编辑态结束，显示 store 旧名
    expect(input.value).toBe(character.name);
  });
});

describe('CharacterCard 删除角色（函数式 patch）', () => {
  const other: DuanjuCharacter = { id: 'c2', name: '配角', profile: '灰袍老者', sheetImages: [], updatedAt: 1 };

  it('排队期间别的角色改动先落库：删除轮到时基于最新 project 提交，不把排队中的改动覆盖回去', async () => {
    // 服务端：把收到的 fields 应用到当前 project 并 bump revision（真实 store.patch 会 adopt 它）
    vi.mocked(patchDuanju).mockImplementation(async (_id, _rev, fields) => {
      const cur = useDuanjuStore.getState().project!;
      return { ...cur, revision: cur.revision + 1, ...fields } as DuanjuProject;
    });
    // 真实 patch 带「排队期间切书不再提交」守卫（看 loadedWorkId）：须经 load 打开本书
    vi.mocked(getDuanjuProject).mockResolvedValue({ ...projectWith(character), characters: [character, other] });
    await act(async () => {
      await useDuanjuStore.getState().load(WORK_ID);
    });
    useDuanjuStore.setState({ patch: realPatch });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    // 第一拍在途：模拟另一张角色卡刚改了配角的名字（同在串行队列里，尚未落库）
    const first = deferred<DuanjuProject>();
    vi.mocked(patchDuanju).mockReturnValueOnce(first.promise);
    void useDuanjuStore.getState().patch(WORK_ID, (cur) => ({
      characters: cur.characters.map((c) => (c.id === other.id ? { ...c, name: '配角·改名' } : c)),
    }));

    const c = await render();
    // 立刻点删除：排在上一个提交之后，此刻本地 project 里配角还是旧名
    await act(async () => {
      c.querySelector<HTMLButtonElement>('button[aria-label="删除角色"]')!.click();
    });
    expect(vi.mocked(patchDuanju)).toHaveBeenCalledTimes(1); // 改名在途，删除在排队

    first.resolve({ ...useDuanjuStore.getState().project!, revision: 2, characters: [character, { ...other, name: '配角·改名' }] });
    await flush();
    expect(vi.mocked(patchDuanju)).toHaveBeenCalledTimes(2);
    const submitted = vi.mocked(patchDuanju).mock.calls[1]![2]; // 轮到时已求值的 fields
    // 修复前：对象快照 → ['配角']，把排队期间落库的改名覆盖了回去
    expect(submitted.characters?.map((x) => x.name)).toEqual(['配角·改名']);
    expect(useDuanjuStore.getState().project?.characters.map((x) => x.name)).toEqual(['配角·改名']);
  });
});
