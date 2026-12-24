/**
 * 听书引擎的快照状态源（从 ../tts-player.ts 拆出）：
 * 模块级单例 state + 订阅（useSyncExternalStore 用）+ 错误回调登记 + 倍速持久化键。
 * 引擎其余部分经本模块的实时绑定读取 state（全应用只有这一份状态），整体替换一律走 set()。
 */
import { useSyncExternalStore } from 'react';

export interface PlayerBook {
  /** 作品 id（悬浮窗「回到书」导航用） */
  workId: string;
  /** 引擎唯一键：`workId:章节msgId`——换章=新书，playFrom 走 start 替换 paras
   * （旧实现 bookId=作品 id：换章后 seek 沿用旧章 paras，点新章播旧章内容） */
  bookId: string;
  title: string;
  paras: readonly string[];
  voiceMap: Record<string, string>;
}

export interface PlayerSnapshot {
  bookId: string | null;
  /** 作品 id（与 bookId 同步写；MiniPlayer「回到书」导航用） */
  workId: string | null;
  title: string;
  paraCount: number;
  /** 当前段下标；-1=未在播 */
  idx: number;
  playing: boolean;
  speed: number;
  /** 定时停止的到期时间戳；null=未设置（用户需求：听书定时停止） */
  sleepAt: number | null;
}

export const SPEED_KEY = 'reading-tts-speed';

function loadSpeed(): number {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return [1, 1.25, 1.5, 2].includes(v) ? v : 1;
  } catch {
    return 1;
  }
}

export let state: PlayerSnapshot = { bookId: null, workId: null, title: '', paraCount: 0, idx: -1, playing: false, speed: loadSpeed(), sleepAt: null };
const listeners = new Set<() => void>();

export function set(patch: Partial<PlayerSnapshot>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function getSnapshot(): PlayerSnapshot {
  return state;
}

// ---------- 错误回调（Reader toast 注册） ----------

type ErrorSink = (message: string) => void;
let errorSink: ErrorSink | null = null;

export function setPlayerErrorSink(fn: ErrorSink | null): void {
  errorSink = fn;
}

export function notifyError(message: string): void {
  errorSink?.(message);
}

// ---------- React 绑定 ----------

export function usePlayerSnapshot(): PlayerSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
