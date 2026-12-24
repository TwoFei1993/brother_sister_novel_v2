/**
 * AI 创作向导顶栏（safe-top 适配 APK 状态栏；不透明底——滚动内容不再从标题后透出）：
 * 会话栏开关、标题，以及窄屏「← 返回」/ 桌面「移动端」「返回书架」入口。
 * 纯展示（无 hook、无状态）；从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */
import { Menu, Smartphone, WandSparkles } from 'lucide-react';

interface PlannerHeaderProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** 窄屏「← 返回」与桌面「移动端」按钮同指手机端创建页 */
  onGoMobile: () => void;
  /** 桌面「返回书架」 */
  onGoHome: () => void;
}

export default function PlannerHeader({ sidebarOpen, onToggleSidebar, onGoMobile, onGoHome }: PlannerHeaderProps) {
  return (
    <header className="safe-top flex h-12 shrink-0 items-center gap-1 border-b border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3">
      <button
        type="button"
        onClick={onToggleSidebar}
        data-testid="sidebar-toggle"
        aria-label={sidebarOpen ? '收起会话栏' : '展开会话栏'}
        className="flex h-9 w-9 items-center justify-center rounded-lg text-sm text-[hsl(var(--fg-muted))] hover:bg-[hsl(var(--surface))]"
      >
        <Menu className="h-5 w-5" aria-hidden />
      </button>
      <div className="flex items-center gap-2">
        <WandSparkles className="h-5 w-5" aria-hidden />
        <h1 className="text-base font-semibold">AI 创作向导</h1>
      </div>
      <div className="ml-auto flex items-center gap-1">
        {/* 窄屏只留一个返回；桌面保留双入口 */}
        <button
          type="button"
          onClick={onGoMobile}
          className="rounded px-2 py-1 text-sm text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--fg))] md:hidden"
        >
          ← 返回
        </button>
        <button
          type="button"
          onClick={onGoMobile}
          className="hidden rounded px-2 py-1 text-sm text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--fg))] md:block"
        >
          <Smartphone className="h-4 w-4" aria-hidden />
          移动端
        </button>
        <button
          type="button"
          onClick={onGoHome}
          className="hidden rounded px-2 py-1 text-sm text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--fg))] md:block"
        >
          返回书架
        </button>
      </div>
    </header>
  );
}
