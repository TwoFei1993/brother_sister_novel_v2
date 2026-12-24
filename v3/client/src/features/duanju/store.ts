/**
 * 短剧项目 store（实施计划 T1.10）：project.json 会话缓存 + 乐观锁 PATCH
 *
 * 与 useWorkStore 同哲学：持久化全在服务端，本地仅会话缓存；
 * patch 内部读当前 revision 提交，失败按状态区分冲突与保存错误 由调用方提示刷新。
 *
 * P1/P2 修复（2026-11-14 审查）：
 * - 同 work 刷新不再清空 project——旧实现 load 先置 null，批量出图每张完成回调 load
 *   会让 BatchBar/镜头卡整树卸载重挂（队列实例销毁、旧队列失控、可能重复扣费）；
 * - 请求序号防乱序：并发 load 时旧响应不覆盖新数据（防后续 patch 全 409）；
 * - 跨 work 切换仍清空（loadedWorkId 追踪），防串台。
 */
import { normalizeShots } from '@shared/duanju/legacy';
import { create } from 'zustand';

import { getDuanjuProject, patchDuanju } from '../../api/duanju';
import type { DuanjuPatch, DuanjuProject } from '@shared/duanju';

/** patch 的提交字段：对象=调用方构造的快照；函数=排队轮到时基于最新 project 计算（见 patch 的排队说明） */
export type DuanjuPatchFields = Partial<Omit<DuanjuPatch, 'revision'>> | ((cur: DuanjuProject) => Partial<Omit<DuanjuPatch, 'revision'>>);

interface DuanjuState {
  project: DuanjuProject | null;
  loading: boolean;
  loadError: boolean;
  /** PATCH 进行中（保存按钮禁用） */
  saving: boolean;
  /** 仅 409 提示冲突，其他错误展示具体原因 */
  conflict: boolean;
  saveError: string | null;
  load: (workId: string) => Promise<void>;
  /** 局部字段提交；成功本地刷新并返回 true。
   *  连续提交按顺序排队、每次用上一次返回的 revision（此前直接拿 cur.revision 并发提交——
   *  弱网下连续击键的多个 PATCH 同一 revision，后发的 409、受控值被重置丢字）。 */
  patch: (workId: string, fields: DuanjuPatchFields) => Promise<boolean>;
  /**
   * 接受服务端传来的最新作品数据——加载、保存、流水线写入三个入口统一走这里：
   * 只在当前加载的就是这本书、且版本号不小于本地时才替换（晚到的旧响应不会把版本号退回去，
   * 否则下一次保存会撞版本冲突）。
   */
  adopt: (workId: string, project: DuanjuProject) => void;
  clearConflict: () => void;
  reset: () => void;
}

const INITIAL = {
  project: null,
  loading: false,
  loadError: false,
  saving: false,
  conflict: false,
  saveError: null,
};

/** load 请求序号 + 已加载 workId（模块级，防并发乱序与跨 work 串台） */
let loadSeq = 0;
let loadedWorkId = '';
/** patch 串行队列尾（模块级）：每次提交接在前一次完成之后，执行时再读 revision */
let patchChain: Promise<unknown> = Promise.resolve();

export const useDuanjuStore = create<DuanjuState>()((set, get) => ({
  ...INITIAL,
  load: async (workId) => {
    const seq = ++loadSeq;
    // 同 work 刷新保留现有 project（不闪空）；跨 work 切换清空防串台
    if (loadedWorkId !== workId) set({ ...INITIAL, loading: true });
    else set({ loading: true, loadError: false });
    loadedWorkId = workId;
    try {
      const project = await getDuanjuProject(workId);
      if (seq !== loadSeq) return; // 旧响应丢弃：并发 load 乱序不覆盖新数据
      get().adopt(workId, project); // 流水线期间本地版本号可能已更新：旧响应不把版本号退回去
      set({ loading: false, loadError: false });
    } catch {
      if (seq !== loadSeq) return;
      set({ loadError: true, loading: false }); // 失败保留现有 project
    }
  },
  adopt: (workId, project) => {
    if (loadedWorkId !== workId) return;
    const cur = get().project;
    if (cur && project.revision < cur.revision) return;
    set({ project: normalizeShots(project) });
  },
  patch: (workId, fields) => {
    // 接在前一次提交之后：轮到时再读 project.revision（前一次成功已 adopt 新版本号）。
    // fields 为函数时同样在轮到时求值——前一次的改动已在 project 里，不会被本次的旧快照覆盖回去
    const run = patchChain.then(async () => {
      if (loadedWorkId !== workId) return false; // 排队期间切书：不再提交旧书的改动
      const cur = get().project;
      if (!cur) return false;
      set({ saving: true, conflict: false, saveError: null });
      try {
        const next = await patchDuanju(workId, cur.revision, typeof fields === 'function' ? fields(cur) : fields);
        get().adopt(workId, next);
        set({ saving: false });
        return true;
      } catch (err) {
        if (loadedWorkId !== workId) return false;
        const status = err instanceof Error && 'status' in err ? err.status : undefined;
        const detail = err instanceof Error ? err.message : '请检查网络后重试';
        set({
          saving: false,
          conflict: status === 409,
          saveError: status === 409 ? null : (status === 400 ? '校验失败：' : '保存失败：') + detail,
        });
        return false;
      }
    });
    patchChain = run.catch(() => undefined); // 队列不因单次失败而中断
    return run;
  },
  clearConflict: () => set({ conflict: false, saveError: null }),
  reset: () => {
    loadSeq++;
    loadedWorkId = '';
    set(INITIAL);
  },
}));
