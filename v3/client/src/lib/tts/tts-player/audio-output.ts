/**
 * 单段音频输出（从 ../tts-player.ts 拆出）：当前音频元素的模块级引用（暂停/停止/重起播时挂断用）
 * 与 Promise 化的单段播放。
 */

export let audioRef: { current: HTMLAudioElement | null } = { current: null };

export function playUrl(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    audioRef.current = audio;
    let settled = false;
    const settle = (): void => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    audio.onended = settle;
    audio.onpause = settle;
    audio.onerror = () => {
      if (!settled) {
        settled = true;
        reject(new Error('播放失败'));
      }
    };
    void audio.play();
  });
}
