/**
 * 对话类后台任务的轮询链（纯逻辑，无 React；全书策划 / 章节迭代共用）
 *
 * 轮询链属于任务槽，不属于组件实例——每个槽同一时刻只有一条链，链完成时只通知「当时挂载着的」宿主：
 * - 防重入：切后台再切回（visibilitychange）、切分区再切回（新实例）都只是接上同一条链。此前每个实例
 *   各起一条，两条链写同一个结果槽：旧链迟到时拿旧会话快照落盘、清掉新任务的标记，或晚到一步把结果
 *   再写回槽里（下次挂载被再应用一遍）
 * - 卸载即摘除：宿主卸载后不再收到回复（不写会话、不回调）；链照常跑完，结果留在结果槽、任务标记随之
 *   清掉——下次挂载由 mount 逻辑消费，同一条回复只被一个实例应用
 * - 旧实例的收尾仍可起链：提交请求在途时切走的实例，提交完成后照样 resume（已摘除也起链），链完成时
 *   通知的是此刻挂载着的实例；它经 onPending 得知有链在途，不会再往同一槽提交新任务
 * - 失败：挂载中的宿主收到 onFail；没有宿主时由最后卸载的那个收（结果槽里没有东西可留，等待中的
 *   用户轮必须撤掉）
 */
import { pendingTaskId, waitAndStore } from '../../../../../lib/llmTask';

export interface OutlineChainHandlers {
  /** 本槽有链在途（包括别的实例起的）：宿主置 busy，不再往同一槽提交新任务 */
  onPending: () => void;
  /** 轮询成功且宿主仍在挂载：raw = 模型回复原文（结果已写进结果槽，由宿主消费） */
  onReply: (raw: string) => void;
  /** 轮询失败 / 任务丢失 */
  onFail: (err: unknown) => void;
  /** 链结束（成功 / 失败），仅挂载中的宿主 */
  onSettled: () => void;
}

export interface OutlinePollChains {
  /** 登记为该槽的宿主；槽里有任务且没有在途链则起一条。返回该槽是否在途（宿主据此置 busy）。
   *  一个宿主可以同时管多个槽（章节迭代聊天：迭代槽 + 按章号分的重写槽） */
  resume: (slot: string, h: OutlineChainHandlers) => boolean;
  /** 宿主卸载：在途链完成不再通知它 */
  dispose: () => void;
  /** 宿主重新挂载（StrictMode 双挂载）：恢复可登记 */
  revive: () => void;
}

type Outcome = { ok: true; raw: string } | { ok: false; err: unknown };

/** 各槽的在途链：记着它等的是哪个任务（槽里换了任务就不再接它） */
const inflight = new Map<string, string>();
/** 各槽此刻挂载着的宿主（至多一个） */
const hosts = new Map<string, OutlineChainHandlers>();
/** 各槽最后卸载的宿主：链在途时才记，链失败而无人挂载时由它收 */
const detached = new Map<string, OutlineChainHandlers>();

function settle(slot: string, outcome: Outcome): void {
  inflight.delete(slot);
  const host = hosts.get(slot);
  const last = detached.get(slot);
  hosts.delete(slot);
  detached.delete(slot);
  if (host) {
    if (outcome.ok) host.onReply(outcome.raw);
    else host.onFail(outcome.err);
    host.onSettled();
  } else if (!outcome.ok && last) {
    last.onFail(outcome.err);
  }
}

/** 起链：槽里有任务、且没有链在等同一个任务。返回该槽是否在途 */
function poll(slot: string): boolean {
  const taskId = pendingTaskId(slot);
  if (inflight.get(slot) === taskId) return true;
  if (taskId === null) return false;
  inflight.set(slot, taskId);
  hosts.get(slot)?.onPending();
  void waitAndStore(slot).then(
    (raw) => {
      if (inflight.get(slot) === taskId) settle(slot, { ok: true, raw });
    },
    (err: unknown) => {
      if (inflight.get(slot) === taskId) settle(slot, { ok: false, err });
    },
  );
  return true;
}

export function createOutlinePollChains(): OutlinePollChains {
  /** 本宿主登记在各槽上的回调 */
  const attached = new Map<string, OutlineChainHandlers>();
  let disposed = false;

  function detach(slot: string): void {
    const mine = attached.get(slot);
    attached.delete(slot);
    if (!mine || hosts.get(slot) !== mine) return;
    hosts.delete(slot);
    if (inflight.has(slot)) detached.set(slot, mine);
  }

  return {
    resume(slot, h) {
      // 链结束后槽上的登记随之撤销（settle）：仍登记着 = 登记过，且槽上登记的就是自己
      const registered = attached.has(slot) && hosts.get(slot) === attached.get(slot);
      if (!disposed && !registered) {
        hosts.set(slot, h);
        attached.set(slot, h);
        detached.delete(slot);
      }
      return poll(slot);
    },
    dispose() {
      disposed = true;
      for (const slot of [...attached.keys()]) detach(slot);
    },
    revive() {
      disposed = false;
    },
  };
}
