import { useState } from 'react';

/** 「移动到分组」弹层：选已有分组或新建；确认后批量 PATCH shelfTag（空串=未分类） */
export default function MoveSheet({
  count,
  tags,
  busy,
  onPick,
  onClose,
}: {
  count: number;
  tags: readonly string[];
  busy: boolean;
  onPick: (tag: string) => void;
  onClose: () => void;
}) {
  const [newTag, setNewTag] = useState('');
  return (
    <div className="m-fade fixed inset-0 z-50 flex items-end bg-black/50" onClick={onClose}>
      <div
        className="m-sheet safe-bottom max-h-[70vh] w-full overflow-y-auto rounded-t-2xl bg-[hsl(var(--surface))] p-4"
        onClick={(e) => e.stopPropagation()}
        data-testid="move-sheet"
      >
        <h3 className="mb-3 text-sm font-semibold">移动 {count} 本到分组</h3>
        <button
          type="button"
          onClick={() => onPick('')}
          disabled={busy}
          data-testid="move-uncategorized"
          className="mb-3 h-10 w-full rounded-lg border border-[hsl(var(--border-soft))] text-sm"
        >
          📚 未分类（移出当前分组）
        </button>
        {tags.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {tags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onPick(t)}
                disabled={busy}
                data-testid={`move-tag-${t}`}
                className="h-9 rounded-full border border-[hsl(var(--border-soft))] px-3.5 text-xs"
              >
                {t}
              </button>
            ))}
          </div>
        )}
        <div className="flex shrink-0 gap-2">
          <input
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            placeholder="新建分组名…"
            aria-label="新建分组名"
            data-testid="move-new-tag"
            className="h-10 min-w-0 flex-1 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none focus:border-[hsl(var(--accent))]"
          />
          <button
            type="button"
            onClick={() => onPick(newTag.trim())}
            disabled={busy || !newTag.trim()}
            data-testid="move-create-tag"
            className="h-10 shrink-0 rounded-lg bg-[hsl(var(--accent))] px-4 text-xs font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
          >
            新建并移入
          </button>
        </div>
      </div>
    </div>
  );
}
