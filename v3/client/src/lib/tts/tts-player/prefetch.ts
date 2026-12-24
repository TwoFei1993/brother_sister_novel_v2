/**
 * 听书预取缓存（从 ../tts-player.ts 拆出）：段下标 → 合成中的音频 URL Promise
 * （用户反馈：读书衔接太慢——读第 i 段时第 i+1 段已在后台合成）。播放循环直接对本模块的 Map 做 get/set/delete。
 */

export const prefetch = new Map<number, Promise<string | null>>();

/** 丢弃未消费的预取结果（blob URL 落定即 revoke，防内存泄漏；远程 URL 不需要） */
function dropPrefetch(i: number): void {
  const p = prefetch.get(i);
  if (!p) return;
  prefetch.delete(i);
  void p
    .then((u) => {
      if (u && u.startsWith('blob:')) URL.revokeObjectURL(u);
    })
    .catch(() => undefined);
}

export function clearPrefetch(): void {
  for (const i of [...prefetch.keys()]) dropPrefetch(i);
}

export function revokeIfBlob(url: string | null): void {
  if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
}
