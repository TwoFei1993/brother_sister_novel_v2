/**
 * 分镜「全剧资料检查」对空镜的判定：没填场景的空镜不算待绑定（与审核规则一致，否则每次补镜都会
 * 让黄色提示框常驻，用户只能随便绑一个场景才能消掉）；模型标了「场景未定」的可以明确选「保持为空镜」。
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

async function render(shots: DuanjuShot[]): Promise<HTMLElement> {
  state.project = project(shots);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<BindingRepair project={state.project as DuanjuProject} workId="w1" disabled={false} />);
  });
  return container;
}

async function select(container: HTMLElement, value: string): Promise<void> {
  const el = container.querySelector<HTMLSelectElement>('label select');
  if (!el) throw new Error('没有场景下拉');
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.saving = false;
});
afterEach(async () => {
  await act(async () => {
    for (const r of roots) r.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
});

describe('BindingRepair 对空镜的判定', () => {
  it('没填场景、没有失效角色的空镜：不显示资料检查', async () => {
    const c = await render([shot({ sceneId: null, characterIds: [] })]);
    expect(c.textContent).toBe('');
    expect(state.patch).not.toHaveBeenCalled();
  });

  it('填了却失效的场景：仍提示并可直接改绑', async () => {
    const c = await render([shot({ sceneId: 'gone' })]);
    expect(c.textContent).toContain('1 镜有角色失效或场景待绑定');
    await select(c, 'p1');
    expect(state.patch.mock.calls[0]?.[1].shots[0]).toMatchObject({ sceneId: 'p1', unresolvedScene: undefined });
  });

  it('模型标了「场景未定」的镜：选「保持为空镜」清掉标记，不必随便绑一个场景', async () => {
    const c = await render([shot({ sceneId: null, unresolvedScene: '夜里的码头' })]);
    expect(c.textContent).toContain('1 镜有角色失效或场景待绑定');
    await select(c, '__empty__');
    expect(state.patch).toHaveBeenCalledTimes(1);
    expect(state.patch.mock.calls[0]?.[1].shots[0]).toMatchObject({ sceneId: undefined, unresolvedScene: undefined });
  });
});
