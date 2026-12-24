/**
 * 向导中段的侧栏区：窄屏遮罩（点空白关闭）+ 会话栏容器（桌面常驻可收缩；窄屏浮层）。
 * open=false 时遮罩与容器都不渲染（与原内联条件一致）。纯展示（无 hook、无状态）；
 * 从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */
import PlannerSidebar from '../PlannerSidebar';
import type { PlannerSession } from '../sessions';

interface PlannerSidebarRegionProps {
  open: boolean;
  sessions: PlannerSession[];
  activeId: string;
  onSelect: (sid: string) => void;
  onCreate: () => void;
  onDelete: (id: string) => void;
  /** 遮罩点击与会话栏内「收起」共用 */
  onClose: () => void;
}

export default function PlannerSidebarRegion({
  open,
  sessions,
  activeId,
  onSelect,
  onCreate,
  onDelete,
  onClose,
}: PlannerSidebarRegionProps) {
  return (
    <>
      {/* 窄屏侧栏遮罩（点空白关闭） */}
      {open && (
        <div
          className="absolute inset-0 z-30 bg-black/40 md:hidden"
          onClick={onClose}
          data-testid="planner-sidebar-mask"
        />
      )}
      {/* 侧栏：桌面常驻可收缩；窄屏浮层 */}
      {open && (
        <aside
          className="max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:shadow-xl"
          data-testid="planner-sidebar-wrap"
        >
          <PlannerSidebar
            sessions={sessions}
            activeId={activeId}
            onSelect={onSelect}
            onCreate={onCreate}
            onDelete={onDelete}
            onClose={onClose}
          />
        </aside>
      )}
    </>
  );
}
