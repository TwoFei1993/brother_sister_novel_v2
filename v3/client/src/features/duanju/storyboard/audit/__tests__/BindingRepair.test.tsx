/**
 * 分镜「全剧资料检查」对待绑定场景的处理：
 * - 没填场景的镜头列出来等作者绑定（补镜默认就是空场景）
 * - 选「保持为空镜」给空镜一个出口：记在本机、不再提醒，不改分镜——此前没有出口，每补一镜提示框就常驻，
 *   只能随便绑一个场景才能消掉，反而制造错误绑定
 * - 模型标了「场景未定」的镜头选「保持为空镜」则清掉标记（要落盘）
 * 短剧 store 模块级 mock，不触网。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DuanjuProject, DuanjuShot } from '@shared/duanju';

import BindingRepair from '../BindingRepair';

type PatchFields = { shots: DuanjuShot[] };
const state = vi.hoisted(() => ({
  project: null as unknown,
  saving: false,
  patch: vi.fn(async (_workId: string, _fields: PatchFields): Promise<boolean> => true),
}));
vi.mock('../../../store', () => ({
  useDuanjuStore: Object.assign((sel: (s: typeof state) => unknown) => sel(state), { getState: () => state }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
let seq = 0;
function shot(fields: Partial<DuanjuShot>): DuanjuShot {
  seq += 1;
  return { id: `s${seq}`, index: seq, episodeId: 'e1', dialog: '', characterIds: [], ...fields } as unknown as DuanjuShot;
}
function project(shots: DuanjuShot[]): DuanjuProject {
  return {
    characters: [{ id: 'c1', name: '甲' }],
    scenes: [{ id: 'p1', name: '码头' }],
    episodes: [{ id: 'e1', index: 1 }],
    shots,
  } as unknown as DuanjuProject;
}

async function render(shots: DuanjuShot[]): Promise<{ container: HTMLElement; rerender: (next: DuanjuShot[]) => Promise<void> }> {
  state.project = project(shots);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  const draw = async () => {
    await act(async () => {
      root.render(<BindingRepair project={state.project as DuanjuProject} workId="w1" disabled={false} />);
    });
  };
  await draw();
  return { container, rerender: async (next) => { state.project = project(next); await draw(); } };
}

async function select(container: HTMLElement, value: string): Promise<void> {
  const el = container.querySelector<HTMLSelectElement>('label select');
  if (!el) throw new Error('没有场景下拉');
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const panelCount = (c: HTMLElement): number => c.querySelectorAll('details').length;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  state.saving = false;
});
afterEach(async () => {
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('BindingRepair 对待绑定场景的处理', () => {
  it('没填场景的镜头列在清单里；选「保持为空镜」后收起且不改分镜，重新挂载也不再来', async () => {
    const empty = shot({ sceneId: null });
    const ui = await render([empty]);
    expect(ui.container.textContent).toContain('1 镜有角色失效或场景待绑定');

    await select(ui.container, '__empty__');

    expect(state.patch).not.toHaveBeenCalled();
    expect(panelCount(ui.container)).toBe(0);
    await ui.rerender([empty]); // 重新渲染 / 切回来
    expect(panelCount(ui.container)).toBe(0);
  });

  it('填了却失效的场景：仍提示并可直接改绑', async () => {
    const { container } = await render([shot({ sceneId: 'gone' })]);
    expect(container.textContent).toContain('1 镜有角色失效或场景待绑定');
    await select(container, 'p1');
    expect(state.patch.mock.calls[0]?.[1].shots[0]).toMatchObject({ sceneId: 'p1', unresolvedScene: undefined });
  });

  it('模型标了「场景未定」的镜：选「保持为空镜」清掉标记（落盘），与上一条互不影响', async () => {
    const { container } = await render([shot({ sceneId: null, unresolvedScene: '夜里的码头' })]);
    await select(container, '__empty__');
    expect(state.patch).toHaveBeenCalledTimes(1);
    expect(state.patch.mock.calls[0]?.[1].shots[0]).toMatchObject({ sceneId: undefined, unresolvedScene: undefined });
  });

  it('镜头换了内容（比如绑了失效场景）会重新出现：不再提醒只对「没填场景」有效', async () => {
    const empty = shot({ sceneId: null });
    const ui = await render([empty]);
    await select(ui.container, '__empty__');
    await ui.rerender([{ ...empty, sceneId: 'gone' }]);
    expect(ui.container.textContent).toContain('1 镜有角色失效或场景待绑定');
  });
});
