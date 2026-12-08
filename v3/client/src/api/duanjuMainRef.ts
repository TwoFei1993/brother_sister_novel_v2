/**
 * 设定图归档后把「主参考图」指向新特写——带 409 重试。
 *
 * 背景（2026-12-08 兰若寺实测）：一张设定图要连着归档 3 次（特写/合成版/正面全身），
 * 每次归档都让项目 revision +1，最后一步 PATCH 主参考若沿用较早拿到的 revision，
 * 或页面上同时有别的写入（批量出图、拆镜头回填），就会 409。原写法吞掉这个错误，
 * 结果主参考停留在旧图，分镜帧的脸参考仍是旧画风的图。
 * 做法：每次重试都先重新读取最新 revision 与最新角色列表，再只改这一个角色的 refImageId。
 *
 * 只依赖 apiFetch：duanju.ts 要引用本文件，所以这里不能反向引用 duanju.ts（避免循环依赖）。
 */
import { ApiError, apiFetch } from './client';
import type { DuanjuProject } from '@shared/duanju';

const MAX_TRIES = 5;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function setCharacterMainRef(
  workId: string,
  characterId: string,
  imageId: string,
): Promise<DuanjuProject> {
  const url = `/api/works/${workId}/duanju`;
  let lastErr: unknown;
  for (let i = 0; i < MAX_TRIES; i++) {
    const cur = await apiFetch<DuanjuProject>(url);
    const characters = cur.characters.map((c) => (c.id === characterId ? { ...c, refImageId: imageId } : c));
    try {
      return await apiFetch<DuanjuProject>(url, {
        method: 'PATCH',
        body: JSON.stringify({ revision: cur.revision, characters }),
      });
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      lastErr = err;
      await sleep(400 * (i + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('设置主参考图失败：多次版本冲突');
}
