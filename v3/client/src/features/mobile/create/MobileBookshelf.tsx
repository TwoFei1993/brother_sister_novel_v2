import StudioTools from '../../studio/StudioTools';
/**
 * 移动创作书架（/m/create）：封面网格书架（微信读书式，反馈③）+ 新建入口
 *
 * - 网格视图：有分组的显示为组合封面卡（2×2 拼图），未分类书平铺；点组合卡进入该组网格
 * - 「管理」模式：点选书籍（勾选角标）→ 底部「移动到分组」→ 选已有分组或新建，批量 PATCH shelfTag
 * - 新建：标题+题材；勾「从手写开始」→ 创建后直达正文手写第一章（写完可 AI 润色）
 * - 🪄 AI 向导：右上直达 /planner
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, ListChecks, WandSparkles } from 'lucide-react';

import { listWorks, type WorkSummary } from '../../../api/works';
import { selectStreamingWorkId, useGenerationStore } from '../../../stores/generation';
import { groupByTag } from '../read/ReadShelf';
import { ShelfBookCover, ShelfGroupCard } from '../ShelfCover';
import { useShelfBatch } from '../../bookshelf/useShelfBatch';
import ActiveTaskBadge from './ActiveTaskBadge';
import NewWorkDialog from './shelf/NewWorkDialog';
import MoveSheet from './shelf/MoveSheet';
import { useShelfManagement } from './shelf/useShelfManagement';
import BatchGenerateDialog from '../../bookshelf/BatchGenerateDialog';

import { useCollapsedGroups } from './shelf/useCollapsedGroups';

export default function MobileBookshelf() {
  const navigate = useNavigate();
  const [works, setWorks] = useState<WorkSummary[] | null>(null);
  /** 书架视图：小说/短剧分离（反馈 #1），localStorage 记忆 */
  const [view, setView] = useState<'novel' | 'duanju'>(() =>
    localStorage.getItem('v3-shelf-view') === 'duanju' ? 'duanju' : 'novel',
  );
  const { collapsed, updateGroups } = useCollapsedGroups();
  const { managing, setManaging, selected, setSelected, moveOpen, setMoveOpen, busy, toggleSelect, deleteSelected, moveTo } = useShelfManagement(setWorks);
  const novels = works?.filter(w => w.mode === 'novel' && selected.has(w.id)) ?? [];
  /** 当前进入的分组（null=书架总览：组合封面 + 未分类平铺） */
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  /** 全局生成状态（多槽化）：遍历槽位取任一 streaming 的书 id，书架上标出哪本书正在写 */
  const streamingWorkId = useGenerationStore(selectStreamingWorkId);

  function reload(): void {
    listWorks()
      .then((list) => setWorks([...list].sort((a, b) => b.updatedAt - a.updatedAt)))
      .catch(() => setWorks([]));
  }
  useEffect(() => {
    reload();
  }, []);
  /** 后台生成任务（5s 轮询 /active）：发起连写后切出或刷新，书架仍看得到进度并可取消；
   *  任务终态时自动刷新书架（章数更新） */
  const batch = useShelfBatch(reload);

  /** 分组：tag → 组内按 updatedAt 新→旧（未分类殿后） */
  const groups = useMemo(
    () =>
      works
        ? groupByTag(works.filter((w) => (view === 'duanju' ? w.mode === 'duanju' : w.mode !== 'duanju')))
        : [],
    [works, view],
  );
  const allTags = useMemo(() => groups.map(([t]) => t).filter((t) => t !== '未分类'), [groups]);
  const uncategorized = useMemo(() => groups.find(([t]) => t === '未分类')?.[1] ?? [], [groups]);

  /** 封面卡通用渲染：管理模式=多选勾选；否则导航/进入分组 */
  function renderCover(w: WorkSummary, onOpen: () => void): ReactNode {
    const task = batch.activeByWork[w.id];
    const badges = [
      // 后台生成中的书在封面下方标注进度（卡片很窄，文案要短）；书页仍开着（内存槽在写）时兜底标「生成中」
      ...(task
        ? [`✍️ 连写 ${task.done}/${task.chapterTotal} 章`]
        : streamingWorkId === w.id
          ? ['✍️ 生成中…']
          : []),
      `${w.stats?.chapterCount ?? 0} 章`,
      ...((w.stats?.publishedChapterCount ?? 0) > 0 ? [`已上架 ${w.stats?.publishedChapterCount} 章`] : []),
      ...(w.mode === 'chat' ? ['对话'] : []),
      ...(w.mode === 'duanju' ? ['🎬 短剧'] : []),
    ];
    if (managing) {
      return (
        <ShelfBookCover
          key={w.id}
          book={w}
          manage
          checked={selected.has(w.id)}
          badges={badges}
          onClick={() => toggleSelect(w.id)}
        />
      );
    }
    return (
      <ActiveTaskBadge
        key={w.id}
        task={task}
        cancelling={batch.cancellingIds.has(w.id)}
        onCancel={() => batch.cancelTask(w.id)}
      >
        <ShelfBookCover book={w} badges={badges} onClick={onOpen} />
      </ActiveTaskBadge>
    );
  }

  const grid = 'm-stagger grid grid-cols-3 gap-x-3 gap-y-4 px-4';

  return (
    <div className={`mx-auto max-w-2xl px-4 pt-5 ${managing ? 'pb-44' : 'pb-4'}`}>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-x-2 gap-y-2">
        <div className="shrink-0">
          <p className="m-serif text-[11px] tracking-[0.5em] text-[hsl(var(--fg-muted))]">書 房</p>
          <h1 className="m-serif mt-0.5 text-2xl font-semibold leading-tight">
            {activeTag ?? (view === 'duanju' ? '短剧' : '创作')}
          </h1>
          <div className="mt-1 flex rounded-lg border border-[hsl(var(--border-soft))] p-0.5" role="tablist" aria-label="书架类型">
            {([['novel', '📖 小说'], ['duanju', '🎬 短剧']] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                data-testid={`m-shelf-view-${v}`}
                onClick={() => {
                  setView(v);
                  setSelected(new Set());
                  localStorage.setItem('v3-shelf-view', v);
                  setActiveTag(null);
                }}
                className={`h-7 rounded-md px-2.5 text-xs transition-colors ${
                  view === v
                    ? 'bg-[hsl(var(--accent))] text-[hsl(var(--accent-fg))]'
                    : 'text-[hsl(var(--fg-muted))]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Link
            to="/planner"
            data-testid="shelf-wizard-btn"
            className="flex h-10 items-center gap-1 whitespace-nowrap rounded-lg border border-[hsl(var(--border-soft))] px-3 text-xs text-[hsl(var(--accent))]"
          >
            <WandSparkles className="h-4 w-4" aria-hidden />
            AI 向导
          </Link>
          <button
            type="button"
            onClick={() => {
              setManaging((m) => !m);
              setSelected(new Set());
            }}
            data-testid="shelf-tidy-btn"
            className={`h-10 rounded-lg border px-3 text-xs ${
              managing ? 'border-[hsl(var(--accent))] text-[hsl(var(--accent))]' : 'border-[hsl(var(--border-soft))] text-[hsl(var(--fg-muted))]'
            }`}
          >
            <span className="flex items-center gap-1 whitespace-nowrap">
              {managing ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden />
                  完成
                </>
              ) : (
                <>
                  <ListChecks className="h-3.5 w-3.5" aria-hidden />
                  管理
                </>
              )}
            </span>
          </button>
          <button
            type="button"
            data-testid="new-work-btn"
            onClick={() => setDialogOpen(true)}
            className="m-seal-btn h-10 rounded-lg bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] transition-transform active:scale-95"
          >
            ＋ 新建
          </button>
        </div>
      </header>
      {!managing && <StudioTools mobile />}

      {works === null && <p className="py-16 text-center text-sm text-[hsl(var(--fg-muted))]">书架加载中…</p>}
      {works?.length === 0 && (
        <p className="py-16 text-center text-sm leading-6 text-[hsl(var(--fg-muted))]">
          还没有作品
          <br />
          点右上角「新建」开始一本，或用「AI 向导」从想法起步
        </p>
      )}

      {/* 分组内视图：该组封面网格 */}
      {activeTag !== null &&
        works !== null &&
        (() => {
          const list = groups.find(([t]) => t === activeTag)?.[1] ?? [];
          return (
            <>
              <button
                type="button"
                onClick={() => setActiveTag(null)}
                data-testid="group-back-btn"
                className="mb-3 ml-1 rounded-lg px-2 py-1 text-xs text-[hsl(var(--fg-muted))]"
              >
                ← 全部分组
              </button>
              <div className={grid}>
                {list.map((w) => renderCover(w, () => navigate(`/m/work/${w.id}`)))}
              </div>
            </>
          );
        })()}

      {/* 书架总览：分组组合封面 + 未分类平铺 */}
      {activeTag === null && works !== null && (
        <>
          <div className={`${grid} mb-2`}>
            {allTags
              .filter((t) => !collapsed.includes(t))
              .map((t) => {
                const list = groups.find(([g]) => g === t)?.[1] ?? [];
                return <ShelfGroupCard key={t} tag={t} books={list} onClick={() => setActiveTag(t)} />;
              })}
          </div>
          {allTags.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const next = collapsed.length > 0 ? [] : allTags;
                updateGroups(next);
              }}
              data-testid="toggle-groups-btn"
              className="mb-2 ml-1 text-[11px] text-[hsl(var(--fg-muted))]"
            >
              {collapsed.length > 0 ? '展开全部分组' : '收起全部分组（只看未分类）'}
            </button>
          )}
          {uncategorized.length > 0 && (
            <>
              {allTags.length > 0 && (
                <h2 className="m-serif mb-2 px-1 text-xs tracking-widest text-[hsl(var(--fg-muted))]">◈ 未分类 · {uncategorized.length} 本</h2>
              )}
              <div className={grid}>{uncategorized.map((w) => renderCover(w, () => navigate(`/m/work/${w.id}`)))}</div>
            </>
          )}
        </>
      )}

      {/* 管理模式底部操作条（微信读书式：多选 → 移动到分组） */}
      {managing && selected.size > 0 && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-4 py-3" data-testid="manage-bar">
          {novels.length > 0 && (
            <button className="mb-2 h-11 w-full rounded-xl bg-[hsl(var(--accent))] text-sm text-[hsl(var(--accent-fg))]"
              disabled={busy} type="button" onClick={batch.openDialog}>
              批量生成（{novels.length} 本小说）
            </button>
          )}
          <div className="mx-auto flex max-w-2xl items-center gap-3">
            <span className="shrink-0 text-xs text-[hsl(var(--fg-muted))]">已选 {selected.size} 本</span>
            <button
              type="button"
              onClick={() => setMoveOpen(true)}
              disabled={busy}
              data-testid="move-open-btn"
              className="h-10 flex-1 rounded-xl bg-[hsl(var(--accent))] text-xs font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
            >
              移动到分组…
            </button>
            <button
              type="button"
              onClick={() => void deleteSelected()}
              disabled={busy}
              data-testid="delete-selected-btn"
              className="h-10 flex-1 rounded-xl border border-[hsl(var(--danger))]/60 text-xs text-[hsl(var(--danger))] disabled:opacity-40"
            >
              🗑 删除
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className="h-10 flex-1 rounded-xl border border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg-muted))]">
              取消选择
            </button>
          </div>
        </div>
      )}

      {batch.dialogOpen && <BatchGenerateDialog works={novels} onClose={() => {
        batch.closeDialog();
        setManaging(false);
        setSelected(new Set());
      }} />}
      {moveOpen && <MoveSheet count={selected.size} tags={allTags} busy={busy} onPick={(tag) => void moveTo(tag)} onClose={() => setMoveOpen(false)} />}
      {dialogOpen && <NewWorkDialog onClose={() => setDialogOpen(false)} onCreated={reload} />}
    </div>
  );
}
