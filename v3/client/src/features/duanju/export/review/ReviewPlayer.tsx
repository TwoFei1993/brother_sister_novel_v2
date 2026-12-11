/**
 * 审片播放器弹层（2026-12-11 审片页，lemo-animi 审片机制对照）：
 * 逐帧走片 → 停在问题帧写意见（自动带时间戳+帧号）→ 意见钉在时间轴 → 逐条修到通过。
 * 键盘：空格播放/暂停、←/→ 逐帧（Shift = ±1 秒）；触屏/手机走按钮（APK WebView 键盘不可依赖）。
 */
import { useEffect, useRef, useState } from 'react';

import { duanjuFileUrl } from '../../../../api/duanju';
import { frameAt, formatTime, useFrameStepper } from './useFrameStepper';
import ReviewNoteList from './ReviewNoteList';
import type { ReviewNote } from '@shared/duanju';

export interface ReviewTarget {
  targetType: 'episode' | 'shot';
  targetId: string;
  /** 标题（第 n 集·成片 / 第 n 集·镜 m） */
  title: string;
  /** project.json 里的视频路径（duanju/videos/xxx.mp4） */
  path: string;
}

interface Props {
  workId: string;
  target: ReviewTarget;
  notes: ReviewNote[];
  /** 提交意见（父层调 API 并 adopt 最新 project） */
  onAdd: (draft: { timeSec: number; frameNo: number; text: string }) => Promise<void>;
  onToggleStatus: (note: ReviewNote) => void;
  onDelete: (note: ReviewNote) => void;
  onClose: () => void;
}

export default function ReviewPlayer({ workId, target, notes, onAdd, onToggleStatus, onDelete, onClose }: Props) {
  const { videoRef, currentTime, duration, playing, stepFrame, stepSecond, toggle, seekTo } = useFrameStepper();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // 键盘：焦点在输入框时全部让位给文字输入
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) return;
      if (e.key === ' ') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) stepSecond(-1);
        else stepFrame(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) stepSecond(1);
        else stepFrame(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, stepFrame, stepSecond]);

  async function submit(): Promise<void> {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await onAdd({ timeSec: Math.round(currentTime * 100) / 100, frameNo: frameAt(currentTime), text });
      setDraft('');
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  const openCount = notes.filter((n) => n.status === 'open').length;
  const pct = (t: number): number => (duration > 0 ? Math.min(100, (t / duration) * 100) : 0);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/90" data-testid="review-player">
      <header className="flex items-center gap-2 px-3 py-2 text-sm text-white/90">
        <span className="min-w-0 flex-1 truncate font-medium">
          审片 · {target.title}
          {openCount > 0 && <span className="ml-2 text-xs text-amber-400">{openCount} 条待修</span>}
        </span>
        <button type="button" onClick={onClose} className="rounded px-2 py-1 text-sm hover:bg-white/10" data-testid="review-close">
          ✕ 关闭
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-4 lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 审片对象是生成样片，无字幕轨 */}
          <video
            ref={videoRef}
            src={duanjuFileUrl(workId, target.path)}
            controls
            playsInline
            preload="metadata"
            className="mx-auto max-h-[52vh] w-auto max-w-full rounded-lg bg-black"
            data-testid="review-video"
          />

          {/* 时间轴 + 意见钉 */}
          <div
            role="slider"
            aria-label="时间轴"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration * 100) / 100}
            aria-valuenow={Math.round(currentTime * 100) / 100}
            tabIndex={0}
            className="relative h-9 cursor-pointer rounded-lg bg-white/10"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              seekTo(((e.clientX - rect.left) / rect.width) * duration);
            }}
            data-testid="review-timeline"
          >
            <div className="pointer-events-none absolute top-0 h-1 w-px bg-white/50" style={{ left: `${pct(currentTime)}%` }} />
            {notes.map((n) => (
              <button
                key={n.id}
                type="button"
                title={`${formatTime(n.timeSec)} ${n.text}`}
                onClick={(e) => {
                  e.stopPropagation();
                  seekTo(n.timeSec);
                }}
                className={`absolute top-1.5 h-5 w-2.5 -translate-x-1/2 rounded-sm ${
                  n.status === 'fixed' ? 'bg-emerald-400/80' : 'bg-amber-400'
                }`}
                style={{ left: `${pct(n.timeSec)}%` }}
                data-testid={`review-pin-${n.id}`}
              />
            ))}
          </div>

          {/* 走带控制：键盘（桌面）+ 按钮（触屏等价） */}
          <div className="flex items-center justify-center gap-2 text-white/90">
            <button type="button" onClick={() => stepSecond(-1)} className="h-9 rounded-lg bg-white/10 px-3 text-xs" aria-label="后退 1 秒">
              ⏪1s
            </button>
            <button type="button" onClick={() => stepFrame(-1)} className="h-9 rounded-lg bg-white/10 px-3 text-xs" aria-label="后退一帧">
              ◀帧
            </button>
            <button type="button" onClick={toggle} className="h-9 w-16 rounded-lg bg-white/15 text-sm" data-testid="review-toggle">
              {playing ? '⏸' : '▶'}
            </button>
            <button type="button" onClick={() => stepFrame(1)} className="h-9 rounded-lg bg-white/10 px-3 text-xs" aria-label="前进一帧">
              帧▶
            </button>
            <button type="button" onClick={() => stepSecond(1)} className="h-9 rounded-lg bg-white/10 px-3 text-xs" aria-label="前进 1 秒">
              1s⏩
            </button>
            <span className="ml-2 font-mono text-xs text-white/70" data-testid="review-time">
              {formatTime(currentTime)} · f{frameAt(currentTime)}
            </span>
          </div>
        </div>

        <aside className="flex w-full flex-col gap-2 lg:w-96">
          <div className="rounded-lg border border-white/15 p-2">
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`这一帧有什么问题？（自动钉在 ${formatTime(currentTime)} · f${frameAt(currentTime)}）`}
              rows={3}
              className="w-full resize-none rounded-md bg-black/30 p-2 text-sm text-white placeholder:text-white/40"
              data-testid="review-input"
            />
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!draft.trim() || busy}
              className="mt-1.5 h-8 w-full rounded-md bg-amber-500 px-3 text-sm font-medium text-black disabled:opacity-40"
              data-testid="review-add"
            >
              在当前帧记意见
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-white/15 p-2">
            <ReviewNoteList notes={notes} onSeek={seekTo} onToggleStatus={onToggleStatus} onDelete={onDelete} />
          </div>
        </aside>
      </div>
    </div>
  );
}
