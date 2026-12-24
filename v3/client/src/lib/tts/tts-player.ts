/**
 * 全局听书引擎（番茄式，反馈⑦：退出阅读页后续播 + 悬浮小窗控制）：
 *
 * - 模块级单例：音频与播放循环不随组件卸载停止（离开书页 → 右下角悬浮小窗继续）
 * - useSyncExternalStore 订阅快照；Reader/听书条/悬浮窗共用同一状态源
 * - 逐段合成（useMobileTts 同款双引擎路由：MiniMax 走服务端转发、Edge 走 easyvoice）
 * - 失败自动重试/跳段（连续 3 段失败停止并回调错误）；倍速 1/1.25/1.5/2（反馈⑤，持久化）
 *
 * 实现已拆到 ./tts-player/ 子目录；本文件保留播放循环（token/currentBook/routed）、公开控制、定时停止、
 * 调试出口与 React 绑定，并转发原导出（调用方与测试的 import 路径不变）：
 * - store：快照状态源（state / set / 订阅 / 错误回调 / 倍速持久化键）
 * - synth：逐段合成与退避重试
 * - prefetch：预取缓存
 * - media-session：原生保活桥与 MediaSession 元数据
 * - audio-output：当前音频元素引用与单段播放
 */
import { NARRATOR_VOICE_KEY } from './voice-route';
import { routeMobileParas, type MobileRoutedPara } from './mobile-cast';
import { audioRef, playUrl } from './tts-player/audio-output';
import { nativeKeepAlive, updateMediaSession } from './tts-player/media-session';
import { clearPrefetch, prefetch, revokeIfBlob } from './tts-player/prefetch';
import { synthWithRetry } from './tts-player/synth';
import { notifyError, set, SPEED_KEY, state, usePlayerSnapshot, type PlayerBook } from './tts-player/store';

export { synthParaUrl } from './tts-player/synth';
export { setPlayerErrorSink, usePlayerSnapshot } from './tts-player/store';
export type { PlayerBook, PlayerSnapshot } from './tts-player/store';

let token = 0;
let currentBook: PlayerBook | null = null;
let routed: MobileRoutedPara[] = [];

function aliveOf(my: number): boolean {
  return token === my;
}

// ---------- 熄屏续播（用户需求：手机熄屏听书不停） ----------

function setupMediaSessionHandlers(): void {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler('play', () => playerResume());
    navigator.mediaSession.setActionHandler('pause', () => playerPause());
    navigator.mediaSession.setActionHandler('stop', () => playerStop());
  } catch {
    /* 部分 WebView 不支持某些 action */
  }
}

if (typeof window !== 'undefined') setupMediaSessionHandlers();

/** 从 fromIdx 起播（token 作废旧循环） */
function runLoop(fromIdx: number): void {
  const my = ++token;
  const alive = (): boolean => aliveOf(my);
  if (!currentBook) return;
  audioRef.current?.pause();
  clearPrefetch(); // seek/倍速/换书旧预取全部作废
  routed = routeMobileParas(currentBook.paras, currentBook.voiceMap);
  set({ idx: fromIdx, playing: true, paraCount: currentBook.paras.length });
  nativeKeepAlive(true); // 播放中启动前台保活服务（熄屏续播，App 场景）
  if (currentBook) updateMediaSession(currentBook.title, fromIdx);
  void (async () => {
    let consecutiveFailures = 0;
    for (let i = Math.max(0, fromIdx); i < routed.length; i += 1) {
      if (!alive()) return;
      set({ idx: i, playing: true });
      if (currentBook) updateMediaSession(currentBook.title, i);
      // 当前段：命中预取直接用（合成早已在跑），未命中现合成
      const pending = prefetch.get(i) ?? synthWithRetry(routed[i]!.text, routed[i]!.voice, state.speed, alive);
      prefetch.delete(i);
      // 预取下一段：播放当前段（通常 5-20s）的时间足够后台合成完成 → 无缝衔接
      const nxt = routed[i + 1];
      if (nxt && !prefetch.has(i + 1)) {
        prefetch.set(i + 1, synthWithRetry(nxt.text, nxt.voice, state.speed, alive));
      }
      const url = await pending;
      if (!alive()) {
        revokeIfBlob(url);
        return;
      }
      if (!url) {
        consecutiveFailures += 1;
        notifyError(`第 ${i + 1} 段合成失败，已跳过`);
        if (consecutiveFailures >= 3) {
          set({ playing: false });
          nativeKeepAlive(false);
          notifyError('连续多段合成失败，已停止听书（请稍后重试）');
          return;
        }
        continue;
      }
      consecutiveFailures = 0;
      try {
        await playUrl(url);
      } catch {
        if (alive()) notifyError(`第 ${i + 1} 段播放失败，已跳过`);
      } finally {
        revokeIfBlob(url); // 播完/跳过都释放本段 blob（Edge 引擎是远程 URL，自动跳过）
      }
      if (!alive()) return;
    }
    if (alive()) {
      // 整本播完：清空悬浮窗（与番茄一致，播完即收）
      nativeKeepAlive(false);
      set({ bookId: null, workId: null, idx: -1, playing: false });
    }
  })();
}

// ---------- 公开控制 ----------

export function playerStart(book: PlayerBook, fromIdx = 0): void {
  const sameBook = currentBook?.bookId === book.bookId;
  currentBook = book;
  if (sameBook) {
    playerSeek(fromIdx);
    return;
  }
  // 关键：换书启动必须写入 bookId/title——UI（进度条/悬浮窗）靠 bookId 匹配显示，
  // 缺失会导致「引擎在播但界面全静默」（深度验证 T6-e 实锤）
  set({ bookId: book.bookId, workId: book.workId, title: book.title, paraCount: book.paras.length, idx: fromIdx, playing: true });
  runLoop(fromIdx);
}

// ---------- 定时停止（用户需求：听书定时停止） ----------

function clearSleepTimer(): void {
  state.sleepAt = null;
}

/** 设置定时停止（分钟）；到点自动暂停（保留段锚点，回来可继续听）。分钟 ≤0 = 取消 */
export function setSleepTimer(minutes: number): void {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    clearSleepTimer();
    set({ sleepAt: null });
    return;
  }
  state.sleepAt = Date.now() + minutes * 60_000;
  set({ sleepAt: state.sleepAt });
}

/** 常驻秒级 tick（模块级单次注册，开销可忽略）：只在 sleepAt 非空时工作，到点暂停并清定时 */
if (typeof window !== 'undefined') {
  window.setInterval(() => {
    if (state.sleepAt === null) return;
    if (Date.now() < state.sleepAt) return;
    clearSleepTimer();
    if (state.playing) playerPause();
  }, 1000);
}

export function sleepRemainMs(): number | null {
  return state.sleepAt === null ? null : Math.max(0, state.sleepAt - Date.now());
}

const SLEEP_STEPS = [15, 30, 45, 60]; // 分钟（用户需求：听书定时停止挡位）

/** 挡位循环：关→15→30→45→60→15…；返回新挡位（分钟）。倒计时中切换取「≥剩余」的下一挡 */
export function cycleSleepTimer(): number {
  const cur = sleepRemainMs() ?? 0;
  const curMin = Math.ceil(cur / 60000);
  const idx = curMin > 0 ? SLEEP_STEPS.findIndex((m) => m >= curMin) : -1;
  const next = idx === -1 || idx === SLEEP_STEPS.length - 1 ? SLEEP_STEPS[0]! : SLEEP_STEPS[idx + 1]!;
  setSleepTimer(next);
  return next;
}

export function playerStop(): void {
  token += 1;
  audioRef.current?.pause();
  clearPrefetch();
  currentBook = null;
  nativeKeepAlive(false);
  clearSleepTimer();
  set({ bookId: null, workId: null, idx: -1, playing: false });
}

export function playerPause(): void {
  token += 1;
  audioRef.current?.pause();
  nativeKeepAlive(false);
  set({ playing: false });
}

export function playerResume(): void {
  if (state.playing || !currentBook) return;
  nativeKeepAlive(true);
  runLoop(Math.max(0, state.idx));
}

export function playerSeek(idx: number): void {
  if (!currentBook) return;
  runLoop(idx);
}

export function playerSetSpeed(speed: number): void {
  try {
    localStorage.setItem(SPEED_KEY, String(speed));
  } catch {
    /* 静默 */
  }
  set({ speed });
  if (state.playing) runLoop(Math.max(0, state.idx)); // 播放中即时生效（从当前段重合成）
}

/** 当前书上下文的旁白/缺省声兜底（引擎路由用 voiceMap，缺 narrator 键走默认主持人女） */
export function playerCurrentBookId(): string | null {
  return currentBook?.bookId ?? null;
}

// ---------- 调试出口（控制台：__ttsPlayer.snapshot 实时状态） ----------

if (typeof window !== 'undefined') {
  (window as unknown as { __ttsPlayer: object }).__ttsPlayer = {
    get snapshot() {
      return state;
    },
    get hasBook() {
      return currentBook !== null;
    },
    get currentParas() {
      return currentBook?.paras ?? [];
    },
  };
}

// ---------- React 绑定 ----------

/** useBookPlayer 返回视图（播放控制 + 暂停态；测试与调用方共用类型） */
export interface UseBookPlayerView {
  playingIdx: number;
  playing: boolean;
  paused: boolean;
  paraCount: number;
  speed: number;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  playFrom: (i: number) => void;
}

/**
 * 绑定某本书的播放视图（Reader 听书条/悬浮窗共用）：
 * 快照属于本书时返回实况，否则返回空闲态；playFrom 在非本书/未启动时自动 start（跨章安全——
 * bookId 含章节 id，换章必然 start 换 paras）。pause/paused 支撑「点播放中段落=暂停」交互。
 */
export function useBookPlayer(book: PlayerBook | null): UseBookPlayerView {
  const snap = usePlayerSnapshot();
  const mine = !!book && snap.bookId !== null && snap.bookId === book.bookId;
  return {
    playingIdx: mine ? snap.idx : -1,
    playing: mine && snap.playing,
    /** 暂停态：本书快照、未播、段锚点保留（提示条/顶栏三态切换用） */
    paused: mine && !snap.playing && snap.idx >= 0,
    paraCount: mine ? snap.paraCount : 0,
    speed: snap.speed,
    stop: playerStop,
    pause: playerPause,
    resume: playerResume,
    playFrom: (i: number): void => {
      if (!book) return;
      if (currentBook?.bookId === book.bookId) {
        if (snap.playing && snap.idx === i) {
          playerPause(); // 点正在播放的段落 = 暂停（反馈：点段落像「停止」，应有暂停）
          return;
        }
        playerSeek(i);
        return;
      }
      playerStart(book, i);
    },
  };
}
