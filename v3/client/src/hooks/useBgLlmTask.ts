/**
 * LLM 后台任务 hook（切出 App 后生成继续）：提交 → server 后台执行 → 轮询拉取
 *
 * - taskId 持久化 localStorage（slot 隔离）——切出/刷新/站内离开后 mount 自动恢复轮询
 *   （挂载即恢复 + visibilitychange；面板也可显式调 resume），完成即回调 onDone（结果不丢）
 * - 失败/过期/丢失 → onError + 清 slot（可重新提交）——恢复路径命中失败终态同样回调
 * - server 端预算协商与前端 generateTextOnce 同语义（空输出加倍 ≤4 轮 cap 64000）
 *
 * 同一时刻只有一条链在跑（恢复链 / 提交链共用令牌）：开新链即作废旧链——旧链在每个 await 之后
 * 发现令牌不是自己就静默退出，不 setState、不回调、不清 slot。否则回页时恢复链的首个 GET 还在途
 * （面板的忙碌守卫尚未亮起）、此刻点提交，两条链会并存：旧链终态清掉新任务的锚点、onDone 调两次。
 * resume 一进入就乐观显示「生成中」，让面板的忙碌守卫立刻生效。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { apiFetch } from '../api/client';

export interface BgTaskState {
  status: 'submitting' | 'running' | 'done' | 'failed' | 'expired' | 'lost';
  label?: string;
  /** done 时的结果文本 */
  text?: string;
  error?: string;
  /** 已等待秒数（running 时心跳） */
  elapsedSec?: number;
}

const POLL_MS = 3000;
const TASK_TIMEOUT_MS = 20 * 60 * 1000;
const TIMEOUT_MESSAGE = '超时（20 分钟未完成）';

type TaskStatus = { status: string; text?: string; error?: string };
/** 链令牌：每个对象唯一，chainRef 持有当前链的令牌 */
type ChainToken = object;

/** slot 持久化 key（跨刷新恢复轮询） */
const slotKey = (slot: string): string => `v3-bg-llm-task-${slot}`;

const fetchStatus = (taskId: string): Promise<TaskStatus> => apiFetch<TaskStatus>(`/api/llm/tasks/${taskId}`);

export function useBgLlmTask(slot: string, onDone: (text: string) => void, onError: (msg: string) => void) {
  const [state, setState] = useState<BgTaskState | null>(null);
  const mountedRef = useRef(true);
  /** 最近一次渲染的 state：resume 乐观置「生成中」后首个 GET 失败时据此回滚 */
  const stateRef = useRef<BgTaskState | null>(null);
  stateRef.current = state;
  const onDoneRef = useRef(onDone);
  const onErrorRef = useRef(onError);
  onDoneRef.current = onDone;
  onErrorRef.current = onError;

  const clearSlot = useCallback(() => localStorage.removeItem(slotKey(slot)), [slot]);

  /** 轮询链令牌：非 null = 有链在跑（mount 恢复 / visibilitychange 恢复 / submit 路径共用） */
  const chainRef = useRef<ChainToken | null>(null);
  /** 开新链（同时作废旧链）并返回它的令牌 */
  const beginChain = useCallback((): ChainToken => {
    chainRef.current = {};
    return chainRef.current;
  }, []);
  /** 链是否仍然有效：令牌未被取代且组件仍挂载。每个 await 之后都要过这一关 */
  const alive = useCallback((token: ChainToken): boolean => chainRef.current === token && mountedRef.current, []);
  const endChain = useCallback((token: ChainToken): void => {
    if (chainRef.current === token) chainRef.current = null; // 已被新链取代时不动（新链的令牌还在用）
  }, []);

  /** 轮询链：3s 一拍直到终态。令牌失效（卸载 / 被新链取代）即静默退出 */
  const poll = useCallback(
    async (token: ChainToken, taskId: string, label?: string): Promise<void> => {
      const t0 = Date.now();
      try {
        while (Date.now() - t0 < TASK_TIMEOUT_MS) {
          await new Promise((r) => setTimeout(r, POLL_MS));
          if (!alive(token)) return; // 卸载 / 被取代：不再发请求（否则会清掉进行中任务的锚点，回页无法恢复）
          let j: TaskStatus;
          try {
            j = await fetchStatus(taskId);
          } catch {
            if (!alive(token)) return;
            continue; // 单次轮询抖动静默重试
          }
          if (!alive(token)) return;
          if (j.status === 'done') {
            clearSlot();
            setState({ status: 'done', text: j.text, label });
            onDoneRef.current(j.text ?? '');
            return;
          }
          if (j.status === 'failed') {
            clearSlot();
            setState({ status: 'failed', error: j.error, label });
            onErrorRef.current(j.error ?? '生成失败');
            return;
          }
          if (j.status === 'lost' || j.status === 'expired') {
            clearSlot();
            setState({ status: j.status, error: j.error, label });
            onErrorRef.current(j.error ?? '任务丢失，请重新提交');
            return;
          }
          setState({ status: 'running', label, elapsedSec: Math.round((Date.now() - t0) / 1000) });
        }
        clearSlot();
        setState({ status: 'failed', error: TIMEOUT_MESSAGE, label });
        onErrorRef.current(TIMEOUT_MESSAGE);
      } finally {
        endChain(token);
      }
    },
    [alive, clearSlot, endChain],
  );

  /** 提交后台任务并开始轮询（组件卸载不中断——server 端继续执行） */
  const submit = useCallback(
    async (body: {
      source: string;
      model: string;
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      params?: Record<string, unknown>;
      thinking?: boolean;
      label?: string;
    }): Promise<void> => {
      const token = beginChain(); // 作废在跑的恢复链：它之后的回调一律不再执行
      setState({ status: 'submitting', label: body.label });
      let taskId: string;
      try {
        const r = await apiFetch<{ taskId: string }>('/api/llm/tasks', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        taskId = r.taskId;
      } catch (err) {
        if (!alive(token)) return; // 卸载 / 已被别的链取代：不再回调
        endChain(token);
        // 404「接口不存在」= 服务端版本过旧（后台任务接口是近期功能）——给可执行的升级指引而非裸文案
        const status = (err as { status?: number }).status;
        const raw = err instanceof Error ? err.message : '提交失败';
        const msg =
          status === 404
            ? '服务端版本过旧，缺少后台任务接口——本地请重启 server，线上请更新部署版本'
            : raw;
        setState({ status: 'failed', error: msg });
        onErrorRef.current(msg);
        return;
      }
      localStorage.setItem(slotKey(slot), taskId); // 卸载后也要写：任务已创建，回页靠它恢复
      if (!alive(token)) {
        endChain(token);
        return; // 卸载 / 已被别的链取代：不再起轮询
      }
      setState({ status: 'running', label: body.label, elapsedSec: 0 });
      void poll(token, taskId, body.label);
    },
    [slot, alive, beginChain, endChain, poll],
  );

  /** 恢复轮询（mount/visibilitychange 时触发）：slot 有未完成任务 → 继续轮询。
   *  已有链在跑则不动作（mount resume 与 visibilitychange resume 不会各起一条 → onDone 调两次） */
  const resume = useCallback((): void => {
    if (chainRef.current) return;
    const taskId = localStorage.getItem(slotKey(slot));
    if (!taskId) return;
    const token = beginChain();
    const prev = stateRef.current;
    setState({ status: 'running' }); // 乐观：恢复一进入就显示「生成中」，面板的忙碌守卫立刻生效
    void (async () => {
      try {
        let j: TaskStatus;
        try {
          j = await fetchStatus(taskId);
        } catch {
          if (alive(token)) setState(prev); // 网络抖动：回滚乐观态，下次可见时再试
          return;
        }
        if (!alive(token)) return; // 卸载，或期间已被 submit 取代
        if (j.status === 'done') {
          clearSlot();
          setState({ status: 'done', text: j.text, label: undefined });
          onDoneRef.current(j.text ?? '');
        } else if (j.status === 'running') {
          setState({ status: 'running' });
          await poll(token, taskId);
        } else if (j.status === 'failed' || j.status === 'lost' || j.status === 'expired') {
          // 失败终态也要回调 onError：只 setState 的话面板上的错误条不会出现，用户不知道任务已死
          clearSlot();
          setState({ status: j.status, error: j.error, label: undefined });
          onErrorRef.current(j.error ?? (j.status === 'failed' ? '生成失败' : '任务丢失，请重新提交'));
        } else {
          setState(prev); // 未知状态：回滚乐观态
        }
      } finally {
        endChain(token);
      }
    })();
  }, [slot, alive, beginChain, clearSlot, endChain, poll]);

  // P2 修复：挂载置 true / 卸载置 false——StrictMode 双挂载下第二次 mount 必须重置回 true，
  // 否则首轮 cleanup 已置 false，轮询守卫直接短路（e2e 实测踩过）
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // 挂载即恢复：站内离开再回来直接显示「生成中」并续完——此前要靠各面板记得调 resume，
  // 漏调的面板（PlannerPage / CharacterCard）回页看不到进行中任务，用户以为没发出又点一次（重复计费）
  useEffect(() => {
    resume();
  }, [resume]);

  // 移动端切回 App 时立即续轮询（iOS/Android 后台冻结会暂停轮询定时器——
  // visibilitychange visible 是系统恢复信号，此时检查 slot 任务状态补上进度）
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') resume();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [resume]);

  return { state, submit, resume, clear: clearSlot };
}

/** 供 pane 手动调用 resume 的便捷包装（非 hook，mount 时一次性） */
export function resumeBgLlmTask(slot: string, onDone: (text: string) => void): void {
  const taskId = localStorage.getItem(slotKey(slot));
  if (!taskId) return;
  void (async () => {
    try {
      const j = await fetchStatus(taskId);
      if (j.status === 'done') {
        clearSlotOf(slot);
        onDone(j.text ?? '');
      }
    } catch {
      /* 忽略 */
    }
  })();
}

function clearSlotOf(slot: string): void {
  localStorage.removeItem(slotKey(slot));
}
