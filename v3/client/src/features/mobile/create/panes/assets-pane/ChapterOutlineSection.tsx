/**
 * 手机资料页「章节大纲」区（从 ../AssetsPane.tsx 拆出）：章大纲列表 + 行内改写表单；纯展示，编辑态与保存由父组件持有
 */
import { chapterTitle } from '../../../../../lib/chapter-title';
import { volumeOfChapter } from '../../../../../lib/outline/chapters';
import type { ChapterOutlineItem, VolumeOutlineItem } from '@shared/work';

interface Props {
  outlines: ChapterOutlineItem[];
  volumes: VolumeOutlineItem[];
  /** 下一章章号（列表里标「← 下一章」） */
  nextIndex: number;
  editingIdx: number | null;
  draftTitle: string;
  draftPlot: string;
  saving: boolean;
  onStartEdit: (o: ChapterOutlineItem) => void;
  onTitleChange: (v: string) => void;
  onPlotChange: (v: string) => void;
  onSave: (index: number) => Promise<void>;
  onCancel: () => void;
}

export function ChapterOutlineSection({
  outlines,
  volumes,
  nextIndex,
  editingIdx,
  draftTitle,
  draftPlot,
  saving,
  onStartEdit,
  onTitleChange,
  onPlotChange,
  onSave,
  onCancel,
}: Props) {
  return (
    <section className="rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-4">
      <h2 className="mb-2 text-sm font-semibold">章节大纲</h2>
      <p className="mb-2 text-[10px] text-[hsl(var(--fg-muted))]">点条目可改写标题与剧情要点（改写后按大纲写以此为准）</p>
      {outlines.length === 0 && (
        <p className="text-xs text-[hsl(var(--fg-muted))]">暂无章节大纲（可在桌面版一键导入或对话大纲生成）</p>
      )}
      <ol className="flex flex-col gap-1.5">
        {outlines.map((o) => {
          const active = o.index === nextIndex;
          if (editingIdx === o.index) {
            return (
              <li key={o.index} className="rounded-lg border border-[hsl(var(--accent))]/50 bg-[hsl(var(--accent))]/5 p-2.5" data-testid={`outline-edit-${o.index}`}>
                <input
                  value={draftTitle}
                  onChange={(e) => onTitleChange(e.target.value)}
                  aria-label={`第${o.index}章标题`}
                  className="mb-1.5 h-9 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none focus:border-[hsl(var(--accent))]"
                />
                <textarea
                  value={draftPlot}
                  onChange={(e) => onPlotChange(e.target.value)}
                  rows={4}
                  aria-label={`第${o.index}章剧情要点`}
                  className="w-full resize-y rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] p-2 text-xs leading-5 outline-none focus:border-[hsl(var(--accent))]"
                />
                <div className="mt-1.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void onSave(o.index)}
                    disabled={saving}
                    data-testid={`outline-save-${o.index}`}
                    className="h-8 flex-1 rounded-lg bg-[hsl(var(--accent))] text-xs font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
                  >
                    {saving ? '保存中…' : '保存'}
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    className="h-8 flex-1 rounded-lg border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg-muted))]"
                  >
                    取消
                  </button>
                </div>
              </li>
            );
          }
          return (
            <li key={o.index}>
              <button
                type="button"
                onClick={() => onStartEdit(o)}
                data-testid={`outline-item-${o.index}`}
                className={`w-full rounded-lg px-3 py-2 text-left text-xs leading-5 ${
                  active ? 'border border-[hsl(var(--accent))]/50 bg-[hsl(var(--accent))]/10' : ''
                }`}
              >
                <span className={active ? 'font-medium text-[hsl(var(--accent))]' : 'font-medium'}>
                  {chapterTitle(o.index, o.title)}
                </span>
                {volumeOfChapter(volumes, o.index) && (
                  <span className="ml-1.5 rounded-full border border-[hsl(var(--border-soft))] px-1.5 py-0.5 text-[10px] text-[hsl(var(--fg-muted))]">
                    {volumeOfChapter(volumes, o.index)}
                  </span>
                )}
                {active && <span className="ml-1.5 text-[10px] text-[hsl(var(--accent))]">← 下一章</span>}
                <p className="mt-0.5 text-[hsl(var(--fg-muted))]">{o.plot}</p>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
