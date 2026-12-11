/**
 * 审片播放器步进 hook（2026-12-11 审片页，lemo-animi 审片机制对照）：
 * 空格暂停、左右键逐帧、意见锚点 = currentTime 秒（浏览器无绝对帧号 API，
 * 帧号 = round(timeSec × 24) 仅为展示约定——H3 原生 24fps）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** H3 原生帧率；帧号展示约定 */
export const REVIEW_FPS = 24;

/** 帧号展示值（非事实源——seek 回跳一律用 timeSec） */
export function frameAt(timeSec: number, fps: number = REVIEW_FPS): number {
  return Math.max(0, Math.round(timeSec * fps));
}

/** 「0:03.42」格式（意见钉与列表统一用它） */
export function formatTime(timeSec: number): string {
  const m = Math.floor(timeSec / 60);
  const s = timeSec - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export function useFrameStepper() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => setCurrentTime(v.currentTime);
    const onMeta = () => setDuration(Number.isFinite(v.duration) ? v.duration : 0);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('seeked', onTime);
    v.addEventListener('loadedmetadata', onMeta);
    v.addEventListener('durationchange', onMeta);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    return () => {
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('seeked', onTime);
      v.removeEventListener('loadedmetadata', onMeta);
      v.removeEventListener('durationchange', onMeta);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
    };
  }, []);

  const clamp = useCallback((t: number): number => {
    const v = videoRef.current;
    const max = v && Number.isFinite(v.duration) ? v.duration : Number.POSITIVE_INFINITY;
    return Math.min(Math.max(t, 0), max);
  }, []);

  /** ±1 帧（先暂停再步进——播放中步进会立刻被时间轴冲走） */
  const stepFrame = useCallback(
    (dir: 1 | -1) => {
      const v = videoRef.current;
      if (!v) return;
      v.pause();
      v.currentTime = clamp(v.currentTime + dir / REVIEW_FPS);
    },
    [clamp],
  );

  /** ±1 秒（快速跳） */
  const stepSecond = useCallback(
    (dir: 1 | -1) => {
      const v = videoRef.current;
      if (!v) return;
      v.pause();
      v.currentTime = clamp(v.currentTime + dir);
    },
    [clamp],
  );

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  }, []);

  const seekTo = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.pause();
      v.currentTime = clamp(t);
    },
    [clamp],
  );

  return { videoRef, currentTime, duration, playing, stepFrame, stepSecond, toggle, seekTo };
}
