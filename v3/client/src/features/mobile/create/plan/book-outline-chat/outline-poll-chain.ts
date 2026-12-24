/**
 * 全书策划对话的后台轮询链（自 ../BookOutlineChat 抽出：纯逻辑，无 React）
 *
 * - 防重入：同一条链在途时 resume 不再起第二条。切后台再切回的 visibilitychange 会再调 resume——
 *   两条链同拍完成时，第二条被 applyGuard 拒绝却已把结果写回结果槽（waitAndStore 先落盘再返回），
 *   残留结果在下次挂载时被再应用一遍（对话里多出一条重复回复）
 * - 卸载即失效：宿主卸载后在途链完成不再应用、也不消费结果槽——结果留在槽里，下次挂载由 mount
 *   逻辑消费，同一条回复只被一个实例应用（否则旧链与新实例的链各落盘一次）。
 *   失败回滚不受影响：结果槽里没有东西可留，等待中的用户轮必须立即撤掉
 */
import { taskPending, waitAndStore } from '../../../../../lib/llmTask';

export interface OutlineChainHandlers {
  /** 轮询成功且宿主仍在挂载：raw = 模型回复原文 */
  onReply: (raw: string) => void;
  /** 轮询失败 / 任务丢失：无论宿主是否挂载都回调（回滚等待中的用户轮） */
  onFail: (err: unknown) => void;
  /** 链结束（成功 / 失败）：宿主据此清 busy */
  onSettled: () => void;
}

export interface OutlinePollChain {
  /** 有 pending 任务且无在途链才起一条；返回是否真的起了（宿主据此置 busy） */
  resume: (h: OutlineChainHandlers) => boolean;
  /** 宿主卸载：在途链完成不再应用 */
  dispose: () => void;
  /** 宿主重新挂载（StrictMode 双挂载 / 切回同一本书）：恢复可应用 */
  revive: () => void;
}

export function createOutlinePollChain(slot: string): OutlinePollChain {
  let inflight = false;
  let disposed = false;
  return {
    resume(h) {
      if (disposed || inflight || !taskPending(slot)) return false;
      inflight = true;
      void waitAndStore(slot)
        .then((raw) => {
          if (!disposed) h.onReply(raw);
        })
        .catch((err: unknown) => h.onFail(err))
        .finally(() => {
          inflight = false;
          h.onSettled();
        });
      return true;
    },
    dispose() {
      disposed = true;
    },
    revive() {
      disposed = false;
    },
  };
}
