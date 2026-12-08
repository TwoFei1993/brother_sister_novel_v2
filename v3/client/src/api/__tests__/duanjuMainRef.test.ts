import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../client';
import { setCharacterMainRef } from '../duanjuMainRef';

vi.mock('../client', async (orig) => {
  const mod = await orig<typeof import('../client')>();
  return { ...mod, apiFetch: vi.fn() };
});
import { apiFetch } from '../client';

type FetchOpts = Parameters<typeof apiFetch>[1];
interface Sent {
  revision: number;
  characters: Array<{ id: string; refImageId: string }>;
}

const project = (revision: number) => ({
  revision,
  characters: [
    { id: 'c1', name: '甲', refImageId: 'old' },
    { id: 'c2', name: '乙', refImageId: 'keep' },
  ],
});

/** 把 PATCH 的请求体解析成结构化数据（apiFetch 的 body 是 BodyInit，这里约定一律是 JSON 字符串） */
const sentOf = (opts: FetchOpts): Sent => JSON.parse(String(opts?.body)) as Sent;

describe('setCharacterMainRef（设主参考带 409 重试）', () => {
  beforeEach(() => vi.mocked(apiFetch).mockReset());

  it('409 后重新读取最新 revision 再提交，且只改目标角色', async () => {
    const patches: Sent[] = [];
    vi.mocked(apiFetch).mockImplementation((async (_url: string, opts?: FetchOpts) => {
      if (opts?.method === 'PATCH') {
        patches.push(sentOf(opts));
        if (patches.length === 1) throw new ApiError(409, '版本冲突');
        return project(sentOf(opts).revision + 1);
      }
      return project(patches.length === 0 ? 10 : 11); // 第二次读到的是更新后的 revision
    }) as typeof apiFetch);

    await setCharacterMainRef('w1', 'c1', 'new');

    expect(patches).toHaveLength(2);
    expect(patches[0]!.revision).toBe(10);
    expect(patches[1]!.revision).toBe(11); // 重试用了最新 revision，不是沿用旧的
    expect(patches[1]!.characters.find((c) => c.id === 'c1')!.refImageId).toBe('new');
    expect(patches[1]!.characters.find((c) => c.id === 'c2')!.refImageId).toBe('keep');
  });

  it('非 409 错误直接抛出，不重试', async () => {
    let patchCount = 0;
    vi.mocked(apiFetch).mockImplementation((async (_url: string, opts?: FetchOpts) => {
      if (opts?.method === 'PATCH') {
        patchCount++;
        throw new ApiError(500, '服务器错误');
      }
      return project(5);
    }) as typeof apiFetch);

    await expect(setCharacterMainRef('w1', 'c1', 'new')).rejects.toThrow('服务器错误');
    expect(patchCount).toBe(1);
  });
});
