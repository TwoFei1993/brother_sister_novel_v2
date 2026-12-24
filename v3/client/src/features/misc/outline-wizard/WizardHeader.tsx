/**
 * 大纲向导的页头：返回书架链接、标题说明，以及「粘贴 → 抽取 → 导入」三步流程条。
 * 纯静态展示（无 hook、无 props、无状态）；从 ../OutlineWizard.tsx 拆出（原文件超 300 行）。
 */
import { Link } from 'react-router-dom';

export default function WizardHeader() {
  return (
    <>
      <header className="mb-4 flex items-center gap-3 pt-2">
        <Link
          to="/"
          aria-label="返回书架"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[hsl(var(--border-soft))] text-lg transition-colors hover:border-[hsl(var(--accent))]"
        >
          ←
        </Link>
        <h1 className="text-xl font-semibold">大纲向导</h1>
        <span className="text-xs text-[hsl(var(--fg-muted))]">粘贴大纲，一键生成角色卡与世界书草稿</span>
      </header>

      {/* 三步流程条（走查条目⑧：表单页空旷且缺使用引导） */}
      <ol className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] px-3 py-2 text-xs text-[hsl(var(--fg-muted))]">
        <li className="flex items-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[hsl(var(--accent))]/15 text-[11px] font-medium text-[hsl(var(--accent))]">1</span>
          粘贴已有大纲
        </li>
        <li aria-hidden>→</li>
        <li className="flex items-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[hsl(var(--accent))]/15 text-[11px] font-medium text-[hsl(var(--accent))]">2</span>
          智能抽取人物与设定
        </li>
        <li aria-hidden>→</li>
        <li className="flex items-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[hsl(var(--accent))]/15 text-[11px] font-medium text-[hsl(var(--accent))]">3</span>
          导入资产，一键开书
        </li>
      </ol>
    </>
  );
}
