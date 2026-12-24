/**
 * 书架的三块状态展示：加载中 / 加载失败（可重试）/ 空态。
 * 空态按是否有搜索词区分「搜索无结果」与「书架为空（三步引导）」。
 * 纯展示（无 hook、无状态）；从 ../Bookshelf.tsx 拆出（原文件超 300 行）。
 */
import { Link } from 'react-router-dom';
import { LibraryBig, Search } from 'lucide-react';

/** 空态三步引导（第二轮体验改进）：资源 → 建作品 → 写作 */
const EMPTY_STEPS: ReadonlyArray<string> = [
  '① 到「资源中心」导入或创建角色卡 / 世界书',
  '② 「新建作品」并绑定它们',
  '③ 进入写作台，输入剧情方向开始创作',
];

interface ShelfStatesProps {
  loading: boolean;
  loadError: boolean;
  /** 标题搜索词（空态据此区分「搜索无结果」与「书架为空」） */
  query: string;
  /** 过滤排序后没有可展示的作品 */
  empty: boolean;
  onReload: () => void;
  onCreate: () => void;
}

export default function ShelfStates({ loading, loadError, query, empty, onReload, onCreate }: ShelfStatesProps) {
  return (
    <>
      {loading && (
        <p className="py-24 text-center text-sm text-[hsl(var(--fg-muted))]">书架加载中…</p>
      )}

      {loadError && (
        <div className="py-24 text-center">
          <p className="mb-4 text-sm text-[hsl(var(--fg-muted))]">书架加载失败，请检查网络后重试</p>
          <button
            type="button"
            onClick={onReload}
            className="h-10 rounded-lg border border-[hsl(var(--border-soft))] px-5 text-sm transition-colors hover:border-[hsl(var(--accent))]"
          >
            重新加载
          </button>
        </div>
      )}

      {!loading && !loadError && empty && (
        <div className="py-24 text-center">
          <div className="mb-4 flex justify-center text-[hsl(var(--fg-muted))]" aria-hidden="true">
            {query.trim() ? <Search className="h-12 w-12" strokeWidth={1.5} /> : <LibraryBig className="h-12 w-12" strokeWidth={1.5} />}
          </div>
          {query.trim() ? (
            <>
              <p className="text-base">没有找到「{query.trim()}」相关的作品</p>
              <p className="mt-1 text-sm text-[hsl(var(--fg-muted))]">换个关键词试试</p>
            </>
          ) : (
            <>
              <p className="text-base">书架空空如也</p>
              <div
                data-testid="bookshelf-empty-guide"
                className="mx-auto mt-5 max-w-sm rounded-2xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-5 py-4 text-left"
              >
                <p className="mb-2 text-sm font-semibold">三步开始第一本书</p>
                <ol className="flex flex-col gap-1 text-sm leading-6 text-[hsl(var(--fg-muted))]">
                  {EMPTY_STEPS.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    to="/library?tab=hub"
                    className="flex h-10 items-center rounded-lg border border-[hsl(var(--border-soft))] px-4 text-sm transition-colors hover:border-[hsl(var(--accent))]"
                  >
                    去资源中心
                  </Link>
                  <Link
                    to="/wizard"
                    className="flex h-10 items-center rounded-lg border border-[hsl(var(--border-soft))] px-4 text-sm transition-colors hover:border-[hsl(var(--accent))]"
                  >
                    打开创作向导
                  </Link>
                  <button
                    type="button"
                    onClick={onCreate}
                    className="h-10 rounded-lg bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] transition-opacity hover:opacity-90"
                  >
                    ＋ 新建作品
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
