/**
 * 手机资料页「分卷规划」区（从 ../AssetsPane.tsx 拆出）：卷列表 + 卷编辑表单；纯展示，编辑态与保存由父组件持有
 */
import type { VolumeOutlineItem } from '@shared/work';

interface Props {
  volumes: VolumeOutlineItem[];
  /** 正在编辑的卷号（该卷在列表里不重复渲染，由列表后的独立表单渲染） */
  volEditingIdx: number | null;
  volDraft: VolumeOutlineItem | null;
  volSaving: boolean;
  onStartEdit: (v: VolumeOutlineItem) => void;
  onDraftChange: (next: VolumeOutlineItem) => void;
  onSave: () => Promise<void>;
  onAdd: () => void;
  onCancel: () => void;
}

export function VolumeOutlineSection({
  volumes,
  volEditingIdx,
  volDraft,
  volSaving,
  onStartEdit,
  onDraftChange,
  onSave,
  onAdd,
  onCancel,
}: Props) {
  return (
    <section className="rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-4">
      <h2 className="mb-2 text-sm font-semibold">分卷规划</h2>
      <p className="mb-2 text-[10px] text-[hsl(var(--fg-muted))]">
        卷管主线节奏、章管具体剧情——生成各章时自动注入所属卷的主线概述
      </p>
      {volumes.length === 0 && <p className="text-xs text-[hsl(var(--fg-muted))]">暂无分卷（可先分卷再写章，也可不分卷直接用章节大纲）</p>}
      <ol className="flex flex-col gap-1.5">
        {volumes.map((v) => {
          if (volEditingIdx === v.index && volDraft) return null; // 编辑中的卷由列表后的独立表单渲染
          return (
            <li key={v.index}>
              <button
                type="button"
                onClick={() => onStartEdit(v)}
                data-testid={`volume-item-${v.index}`}
                className="w-full rounded-lg px-3 py-2 text-left text-xs leading-5"
              >
                <span className="font-medium">
                  第{v.index}卷《{v.title || '未命名'}</span>
                {v.startChapter ? <span className="text-[hsl(var(--fg-muted))]"> · 第{v.startChapter}章起</span> : null}
                {v.chapterCount ? <span className="text-[hsl(var(--fg-muted))]"> · 共{v.chapterCount}章</span> : null}
                <p className="mt-0.5 line-clamp-2 text-[hsl(var(--fg-muted))]">{v.summary || '（概述待补写）'}</p>
              </button>
            </li>
          );
        })}
      </ol>
      {/* 卷编辑表单（独立于列表：新增卷时 volumes 为空也必须可见——实测空列表 bug 修复） */}
      {volDraft && (
        <div className="mt-2 rounded-lg border border-[hsl(var(--accent))]/50 bg-[hsl(var(--accent))]/5 p-2.5" data-testid="volume-edit-form">
          <div className="mb-1.5 flex gap-1.5">
            <input
              type="number"
              min={1}
              value={volDraft.index}
              onChange={(e) => onDraftChange({ ...volDraft, index: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
              aria-label="卷号"
              className="h-9 w-16 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none focus:border-[hsl(var(--accent))]"
            />
            <input
              value={volDraft.title}
              onChange={(e) => onDraftChange({ ...volDraft, title: e.target.value })}
              placeholder="卷名"
              aria-label="卷名"
              className="h-9 min-w-0 flex-1 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none focus:border-[hsl(var(--accent))]"
            />
            <label className="flex items-center gap-1 text-[10px] text-[hsl(var(--fg-muted))]">
              起始章
              <input
                type="number"
                min={1}
                value={volDraft.startChapter ?? ''}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  onDraftChange({ ...volDraft, startChapter: Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined });
                }}
                aria-label="本卷起始章号"
                className="h-9 w-14 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none focus:border-[hsl(var(--accent))]"
              />
            </label>
            <label className="flex items-center gap-1 text-[10px] text-[hsl(var(--fg-muted))]">
              章数
              <input
                type="number"
                min={1}
                value={volDraft.chapterCount ?? ''}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  onDraftChange({ ...volDraft, chapterCount: Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined });
                }}
                aria-label="本卷章数"
                className="h-9 w-14 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none focus:border-[hsl(var(--accent))]"
              />
            </label>
          </div>
          <textarea
            value={volDraft.summary}
            onChange={(e) => onDraftChange({ ...volDraft, summary: e.target.value })}
            rows={3}
            placeholder="本卷主线概述：本卷起止事件与主线推进（150-300 字）"
            aria-label="本卷主线概述"
            className="w-full resize-y rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] p-2 text-xs leading-5 outline-none focus:border-[hsl(var(--accent))]"
          />
          <div className="mt-1.5 flex gap-2">
            <button
              type="button"
              onClick={() => void onSave()}
              disabled={volSaving}
              data-testid="volume-save"
              className="h-8 flex-1 rounded-lg bg-[hsl(var(--accent))] text-xs font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
            >
              {volSaving ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              onClick={() => {
                // 删除：清空卷名与概述后保存（saveVolume 的全空=删除语义）
                onDraftChange({ ...volDraft, title: '', summary: '' });
              }}
              disabled={volSaving}
              title="清空卷名与概述后点保存即为删除该卷"
              className="h-8 flex-1 rounded-lg border border-red-400/40 text-xs text-red-400 disabled:opacity-40"
            >
              删除
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="h-8 flex-1 rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg-muted))]"
            >
              取消
            </button>
          </div>
        </div>
      )}
      {volDraft === null && (
        <button
          type="button"
          onClick={onAdd}
          data-testid="volume-add"
          className="mt-2 h-9 w-full rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg))] hover:border-[hsl(var(--accent))]"
        >
          ＋ 添加卷
        </button>
      )}
    </section>
  );
}
