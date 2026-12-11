/**
 * 审片意见列表（2026-12-11 审片页）：时间戳+帧号可点回跳；状态开/修；删除。
 * 桌面与手机共用（DuanjuWorkbench 三端一套）。
 */
import { formatTime } from './useFrameStepper';
import type { ReviewNote } from '@shared/duanju';

interface Props {
  notes: ReviewNote[];
  onSeek: (timeSec: number) => void;
  onToggleStatus: (note: ReviewNote) => void;
  onDelete: (note: ReviewNote) => void;
}

export default function ReviewNoteList({ notes, onSeek, onToggleStatus, onDelete }: Props) {
  if (notes.length === 0) {
    return <p className="px-1 py-3 text-xs text-[hsl(var(--fg-muted))]">还没有意见——暂停在问题帧，点「在当前帧记意见」。</p>;
  }
  return (
    <ul className="flex flex-col gap-1.5" data-testid="review-note-list">
      {notes.map((n) => (
        <li
          key={n.id}
          className={`flex items-start gap-2 rounded-lg border px-2 py-1.5 text-xs ${
            n.status === 'fixed'
              ? 'border-emerald-600/40 bg-emerald-500/5 text-[hsl(var(--fg-muted))]'
              : 'border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))]'
          }`}
        >
          <button
            type="button"
            onClick={() => onSeek(n.timeSec)}
            className="shrink-0 rounded bg-black/20 px-1.5 py-0.5 font-mono text-[11px] hover:bg-black/40"
            title="跳到这一帧"
            data-testid={`review-note-seek-${n.id}`}
          >
            {formatTime(n.timeSec)} · f{n.frameNo}
          </button>
          <p className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${n.status === 'fixed' ? 'line-through' : ''}`}>
            {n.text}
          </p>
          <button
            type="button"
            onClick={() => onToggleStatus(n)}
            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${
              n.status === 'fixed' ? 'bg-emerald-600/20 text-emerald-500' : 'bg-[hsl(var(--bg))] text-[hsl(var(--fg-muted))]'
            }`}
            data-testid={`review-note-toggle-${n.id}`}
          >
            {n.status === 'fixed' ? '已修' : '标修'}
          </button>
          <button
            type="button"
            onClick={() => onDelete(n)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--danger))]"
            aria-label="删除意见"
            data-testid={`review-note-del-${n.id}`}
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}
