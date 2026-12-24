/**
 * 熄屏续播与系统媒体卡片（从 ../tts-player.ts 拆出）：原生保活桥（Capacitor KeepAlive 前台服务）与
 * MediaSession 元数据。线控按钮的 handler 注册需要调用播放控制函数，留在 ../tts-player.ts（避免循环依赖）。
 */
import { state } from './store';

/**
 * 原生保活桥（Capacitor 注入 window.Capacitor，动态访问不引依赖）：
 * 播放中启动 MEDIA_PLAYBACK 前台服务——系统不再冻结 WebView，熄屏后
 * 当前段播完 JS 仍可加载下一段（纯 Web 方案在国产 ROM 省电策略下不可靠）。
 */
export function nativeKeepAlive(on: boolean): void {
  try {
    const cap = (window as unknown as { Capacitor?: { Plugins?: { KeepAlive?: { start?: () => void; stop?: () => void } } } }).Capacitor;
    const plugin = cap?.Plugins?.KeepAlive;
    if (!plugin) return; // 纯网页环境无原生桥，静默跳过
    if (on) plugin.start?.();
    else plugin.stop?.();
  } catch {
    /* 原生桥异常不影响播放 */
  }
}

/** MediaSession：锁屏/通知栏媒体卡片 + 线控按钮（系统对播放中媒体放行后台的正规通道） */
export function updateMediaSession(title: string, paraIdx: number): void {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: `第 ${paraIdx + 1} 段`, album: '兄妹小说' });
    navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
  } catch {
    /* 旧 WebView 无 MediaMetadata 静默 */
  }
}
