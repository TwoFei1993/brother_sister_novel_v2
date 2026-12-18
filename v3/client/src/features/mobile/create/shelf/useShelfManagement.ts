import { useState, type Dispatch, type SetStateAction } from 'react';
import { deleteWork, getWork, updateWork, type WorkSummary } from '../../../../api/works';

export function useShelfManagement(setWorks: Dispatch<SetStateAction<WorkSummary[] | null>>) {
  const [managing, setManaging] = useState(false);
  /** 管理模式下勾选的书 */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  function toggleSelect(id: string): void {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 批量删除作品（用户需求 2026-11-11：移动端书架缺删除入口）——逐本 DELETE 整目录，不可恢复 */
  async function deleteSelected(): Promise<void> {
    if (busy || selected.size === 0) return;
    if (!confirm(`删除选中的 ${selected.size} 部作品及其全部数据？此操作不可恢复。`)) return;
    setBusy(true);
    try {
      for (const id of selected) await deleteWork(id);
      setWorks((ws) => (ws ?? []).filter((x) => !selected.has(x.id)));
      setSelected(new Set());
      setManaging(false);
    } catch {
      alert('删除失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  /** 批量移动到分组：逐本取 revision → PATCH shelfTag（微信读书「移动到分组」语义） */
  async function moveTo(tag: string): Promise<void> {
    if (busy || selected.size === 0) return;
    setBusy(true);
    try {
      for (const id of selected) {
        const full = await getWork(id);
        await updateWork(id, { revision: full.revision, shelfTag: tag });
      }
      setWorks((ws) => (ws ?? []).map((x) => (selected.has(x.id) ? { ...x, shelfTag: tag || undefined } : x)));
      setSelected(new Set());
      setMoveOpen(false);
      setManaging(false);
    } catch {
      alert('移动失败（可能版本冲突），请重试');
    } finally {
      setBusy(false);
    }
  }

  return { managing, setManaging, selected, setSelected, moveOpen, setMoveOpen, busy, toggleSelect, deleteSelected, moveTo };
}
