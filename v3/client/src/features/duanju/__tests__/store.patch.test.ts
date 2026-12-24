/**
 * duanju store.patch 串行排队（F11）：连续提交按顺序执行，每次用上一次返回的 revision。
 * 此前并发 PATCH 直接拿 cur.revision 提交——弱网下连续击键的多个请求同一 revision，后发的 409。
 * fields 支持函数式（执行时基于最新 project 计算）：排队后前一个成功会改 project，对象快照会把它覆盖回去。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newDuanjuProject, type DuanjuPatch, type DuanjuProject } from '@shared/duanju';

import { getDuanjuProject, patchDuanju } from '../../../api/duanju';
import { character } from '../lab/__tests__/helpers';
import { useDuanjuStore } from '../store';

vi.mock('../../../api/duanju', () => ({ patchDuanju: vi.fn(), getDuanjuProject: vi.fn() }));

const patchMock = vi.mocked(patchDuanju);
const getMock = vi.mocked(getDuanjuProject);

type Fields = Partial<Omit<DuanjuPatch, 'revision'>>;

/** 按 server 语义应答：只更新提供的顶层字段，revision+1；revision 不符 409 */
function serverApply(base: DuanjuProject): void {
  patchMock.mockImplementation(async (_id, revision, fields: Fields) => {
    if (revision !== base.revision) throw Object.assign(new Error('版本冲突'), { status: 409 });
    Object.assign(base, fields, { revision: revision + 1 });
    return structuredClone(base);
  });
}

/** 走真实 load 装载（设 loadedWorkId）；store 持有 clone，返回的 base 归 patch mock 所有 */
async function loaded(characters: DuanjuProject['characters'] = []): Promise<DuanjuProject> {
  const p = { ...newDuanjuProject({ targetEpisodes: 3, style: '动漫风', protagonists: '' }, 1), characters };
  getMock.mockResolvedValue(structuredClone(p));
  await useDuanjuStore.getState().load('w1');
  useDuanjuStore.setState({ saving: false, conflict: false, saveError: null });
  return p;
}

beforeEach(() => {
  patchMock.mockReset();
  useDuanjuStore.getState().reset();
});

describe('duanju store.patch 串行排队（F11）', () => {
  it('两个并发 patch：顺序执行，第二个用第一个返回的 revision（不再同 revision 409）', async () => {
    const base = await loaded();
    serverApply(base);
    const p1 = useDuanjuStore.getState().patch('w1', { style: '水墨' });
    const p2 = useDuanjuStore.getState().patch('w1', { protagonists: '兄妹' });
    expect(await p1).toBe(true);
    expect(await p2).toBe(true);
    expect(patchMock).toHaveBeenCalledTimes(2);
    expect(patchMock.mock.calls.map((c) => c[1])).toEqual([1, 2]); // 第二次拿的是第一次返回的 revision
    expect(useDuanjuStore.getState().project?.revision).toBe(3);
    expect(useDuanjuStore.getState().conflict).toBe(false);
  });

  it('函数式 fields：执行时基于最新 project 计算，不覆盖前一个 patch 的改动', async () => {
    const base = await loaded([character]);
    serverApply(base);
    const p1 = useDuanjuStore.getState().patch('w1', (cur) => ({ characters: cur.characters.map((c) => ({ ...c, name: '新名' })) }));
    const p2 = useDuanjuStore.getState().patch('w1', (cur) => ({ characters: cur.characters.map((c) => ({ ...c, profile: '新档案' })) }));
    expect(await p1).toBe(true);
    expect(await p2).toBe(true);
    const c = useDuanjuStore.getState().project!.characters[0]!;
    expect(c.name).toBe('新名'); // 没被第二个 patch 的快照覆盖
    expect(c.profile).toBe('新档案');
  });

  it('失败：返回 false 并置 conflict，后续排队的照常执行', async () => {
    const base = await loaded();
    serverApply(base);
    patchMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error('版本冲突'), { status: 409 });
    });
    const p1 = useDuanjuStore.getState().patch('w1', { style: '水墨' });
    const conflictAfterP1 = p1.then(() => useDuanjuStore.getState().conflict);
    const p2 = useDuanjuStore.getState().patch('w1', { protagonists: '兄妹' });
    expect(await p1).toBe(false);
    expect(await conflictAfterP1).toBe(true); // 失败那一刻 conflict 已置位（界面可见）
    expect(await p2).toBe(true);
    expect(useDuanjuStore.getState().project?.style).toBe('动漫风'); // p1 没落
    expect(useDuanjuStore.getState().project?.protagonists).toBe('兄妹');
  });

  it('排队期间切书：不再提交旧书的改动', async () => {
    const base = await loaded();
    serverApply(base);
    let release!: (v: DuanjuProject) => void;
    patchMock.mockImplementationOnce(() => new Promise<DuanjuProject>((r) => (release = r)));
    const slow = useDuanjuStore.getState().patch('w1', { style: '水墨' }); // 在途
    const queued = useDuanjuStore.getState().patch('w1', { protagonists: '兄妹' }); // 排队
    await new Promise((r) => setTimeout(r, 0)); // flush：在途那次已调到 mock（release 已就绪）
    // 期间切到另一本书
    useDuanjuStore.getState().reset();
    release({ ...base, revision: 2, style: '水墨' });
    expect(await slow).toBe(true); // 已在途的那次照常完成
    patchMock.mockClear();
    expect(await queued).toBe(false); // 排队的那次不再提交
    expect(patchMock).not.toHaveBeenCalled();
  });
});
