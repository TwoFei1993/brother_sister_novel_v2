/**
 * useNovelTask 测试 harness（lifecycle / recovery 测试共用；与 useNovelTask.test.tsx 同一套 fetch stub 模式）
 *
 * fetch 替身：提交（可挂起 → 「POST 在途时卸载 / 切书」）→ 增量轮询（按 taskId 分脚本，「挂起拍」手动放行
 * → 「卸载时 poll 在途」）→ 入库消息取回（可挂起 → 「回填 / 终态取回在途时切书」，此刻书级守卫是唯一防线）→ 取消。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import { aiVersion, type Message } from '@shared/message';
import { defaultNovelSettings, type Work } from '@shared/work';

import { setUnauthorizedHandler } from '../../api/client';
import { useGenerationStore } from '../../stores/generation';
import { useSettingsStore } from '../../stores/settings';
import { useWorkStore } from '../../stores/work';

import { useNovelTask } from '../useNovelTask';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function jsonRes(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

export function workFixture(id = 'w1'): Work {
  return {
    id,
    revision: 1,
    title: `任务测试-${id}`,
    mode: 'novel',
    genre: 'hunhe',
    characterIds: [],
    worldbookIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: defaultNovelSettings,
    voiceMap: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

export function chapterMsg(id: string, index: number, content: string): Message {
  return {
    id,
    role: 'assistant',
    name: '小说家',
    content,
    createdAt: 1,
    swipes: [aiVersion(content, 'v1', 1)],
    swipeId: 0,
    extra: {},
    chapter: { index, title: `第${index}章` },
  };
}

/** 脚本里的「挂起拍」占位：请求发出后不立即响应，由测试调 release() 放行 */
export const DEFERRED = Symbol('deferred-poll');

export type ScriptItem = Record<string, unknown> | typeof DEFERRED;

export interface FetchCall {
  path: string;
  init: RequestInit;
}

export interface Harness {
  calls: FetchCall[];
  /** 提交成功响应的 taskId（默认 t1） */
  submitTaskId: string;
  /** true 时提交请求挂起（POST 在途），由 releaseSubmit() 放行 */
  holdSubmit: boolean;
  /** true 时入库消息取回挂起（GET messages 在途），由 release({ messages }) 放行 */
  holdMessages: boolean;
  releaseSubmit: () => void;
  /** 各任务的轮询脚本（key=taskId；依次返回；耗尽后重复最后一项） */
  scripts: Record<string, ScriptItem[]>;
  /** t1 的轮询脚本（scripts.t1 的便捷别名） */
  pollScript: ScriptItem[];
  /** 终态取回的入库消息 */
  storedMessages: Message[];
  /** 放行一个挂起中的响应（轮询拍 / 入库消息取回共用一个队列） */
  release: (payload: Record<string, unknown>, status?: number) => void;
  pendingCount: () => number;
  /** 本次提交的 HTTP 状态（202 正常 / 409 忙 / 其他） */
  submitStatus: number;
}

const POLL_RE = /^\/api\/llm\/tasks\/(t\d+)(?:\?since=\d+)?$/;
const CANCEL_RE = /^\/api\/llm\/tasks\/(t\d+)\/cancel$/;
type Pending = Array<(r: Response) => void>;

/** 按脚本项响应：DEFERRED 挂起（进 pending 队列，由 release() 放行）；{ http: n } 裸状态码（n 不为 2xx 时即抖动 / 401）；其余原样作 payload */
function respond(item: ScriptItem | undefined, path: string, pending: Pending): Response | Promise<Response> {
  if (item === undefined) throw new Error(`unmocked poll: ${path}`);
  if (item === DEFERRED) return new Promise<Response>((resolve) => pending.push(resolve));
  const http = (item as { http?: unknown }).http;
  return typeof http === 'number' ? jsonRes(item, http) : jsonRes(item);
}

export function stubTaskRoute(): Harness {
  const calls: FetchCall[] = [];
  const pollIdx: Record<string, number> = {};
  const pending: Pending = [];
  let pendingSubmit: ((r: Response) => void) | null = null;
  const h: Harness = {
    calls,
    submitTaskId: 't1',
    holdSubmit: false,
    holdMessages: false,
    scripts: {},
    // pollScript 映射到 t1 的脚本：既有用例的 h.pollScript = [...] 写法不变
    get pollScript() {
      return this.scripts.t1 ?? [];
    },
    set pollScript(items: ScriptItem[]) {
      this.scripts.t1 = items;
    },
    storedMessages: [],
    submitStatus: 202,
    pendingCount: () => pending.length,
    release: (payload, status = 200) => {
      const next = pending.shift();
      if (next) next(jsonRes(payload, status));
    },
    releaseSubmit: () => {
      const next = pendingSubmit;
      pendingSubmit = null;
      if (next) next(jsonRes({ taskId: h.submitTaskId }, 202));
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init: init ?? {} });
      if (path === '/api/llm/tasks' && (init?.method ?? 'GET') === 'POST') {
        if (h.holdSubmit) return new Promise<Response>((resolve) => { pendingSubmit = resolve; });
        if (h.submitStatus !== 202) return jsonRes({ code: 'GEN_BUSY', message: '该书已有生成任务进行中' }, h.submitStatus);
        return jsonRes({ taskId: h.submitTaskId }, 202);
      }
      const poll = POLL_RE.exec(path);
      if (poll) {
        const script = h.scripts[poll[1]] ?? [];
        const idx = Math.min(pollIdx[poll[1]] ?? 0, Math.max(0, script.length - 1));
        pollIdx[poll[1]] = (pollIdx[poll[1]] ?? 0) + 1;
        return respond(script[idx], path, pending);
      }
      if (CANCEL_RE.test(path)) return jsonRes({ ok: true });
      if (/^\/api\/works\/w\d+\/messages\?/.test(path)) {
        if (h.holdMessages) return new Promise<Response>((resolve) => pending.push(resolve));
        return jsonRes({ messages: h.storedMessages });
      }
      throw new Error(`unmocked fetch: ${path}`);
    }),
  );
  return h;
}

// ---------- hook harness ----------

const roots: Root[] = [];
export let latest: ReturnType<typeof useNovelTask> | null = null;

/** Probe 组件：workId 由参数给出（同一 root 重新 render 即「切书」——组件实例不变、workId 变化） */
function Probe({ workId }: { workId: string | null }): null {
  latest = useNovelTask(workId);
  return null;
}

/** 新实例挂载（多次调用模拟「卸载后回页」；返回本次 root 便于单独卸载） */
export async function mountHook(workId: string | null): Promise<Root> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(<Probe workId={workId} />);
  });
  return root;
}

/** 同一实例切书：组件实例不变、workId 变化（卸载 effect 的 cleanup 与恢复 effect 都会重跑） */
export async function switchHook(root: Root, workId: string | null): Promise<void> {
  await act(async () => {
    root.render(<Probe workId={workId} />);
  });
}

export async function unmount(root: Root): Promise<void> {
  await act(async () => {
    root.unmount();
  });
  const i = roots.indexOf(root);
  if (i >= 0) roots.splice(i, 1);
}

/** 推进一拍（POLL_MS=1500） */
export async function tick(ms = 1500): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export function pollCalls(h: Harness, taskId = 't1'): FetchCall[] {
  return h.calls.filter((c) => c.path.startsWith(`/api/llm/tasks/${taskId}?since=`));
}

/** 取消请求命中的任务 id（按调用顺序） */
export function cancelCalls(h: Harness): string[] {
  return h.calls.flatMap((c) => CANCEL_RE.exec(c.path)?.[1] ?? []);
}

export function resetStores(): void {
  useGenerationStore.setState({ slots: {} });
  useWorkStore.setState({ work: null, messages: [] });
}

export async function unmountAll(): Promise<void> {
  await act(async () => {
    for (const root of roots) root.unmount();
  });
  roots.length = 0;
  document.body.innerHTML = '';
}

// ---------- 响应夹具与 fetch 替身 ----------

/** submitAndWait 的终局（直接基于 hook 定义——不要经本模块的 latest 推导：let 初始为 null 会被窄化成 null） */
export type Outcome = Awaited<ReturnType<ReturnType<typeof useNovelTask>['submitAndWait']>>;

/** running 进度拍（done/chapterTotal/chapterIndex 可调） */
export const running = (progressLen: number, text: string, done = 0, chapterTotal = 1, chapterIndex = 1): Record<string, unknown> => ({
  status: 'running',
  progressLen,
  progressText: text,
  done,
  chapterTotal,
  phase: 'generating',
  chapterIndex,
});

/** done 终态（带入库消息 id） */
export const donePayload = (...ids: string[]): Record<string, unknown> => ({
  status: 'done',
  resultMessages: ids.length,
  resultMessageIds: ids,
});

/** 提交请求次数（POST /api/llm/tasks） */
export const submitCalls = (h: Harness): number =>
  h.calls.filter((c) => c.path === '/api/llm/tasks' && (c.init.method ?? 'GET') === 'POST').length;

/** 挂载（w1）→ 提交 1 章任务（不等待）→ 返回 root 与 outcome 读取器 */
export async function mountAndSubmit(input: { chapters?: number } = {}): Promise<{ root: Root; outcome: () => Outcome | null }> {
  const root = await mountHook('w1');
  const result: { outcome: Outcome | null } = { outcome: null };
  act(() => {
    void latest!.submitAndWait({ work: workFixture('w1'), mode: 'chapter', directive: '写第一章', ...input }).then((o) => {
      result.outcome = o;
    });
  });
  return { root, outcome: () => result.outcome };
}

/** 换一套任务路由替身并把 t1 脚本设为 script（耗尽后重复最后一项）：恢复路径各终态、持续 5xx / 401 都用它。
 *  返回新的 Harness（调用计数从头开始）——替换前的调用记录不再可查 */
export function restubPoll(script: ScriptItem[]): Harness {
  const h = stubTaskRoute();
  h.pollScript = script;
  return h;
}

/** 测试床：fake timers、空的 localStorage / store、当前书 = w1、已选模型、任务路由替身（默认每拍 running）。
 *  setHarness 在每个用例开始时交回本用例的 Harness */
export function installNovelTaskBed(setHarness: (h: Harness) => void): void {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    resetStores();
    // 当前打开的书 = w1：终态同步 / 运行中回填写 store 前校验「当前 store 就是目标书」（切书守卫）
    useWorkStore.setState({ work: workFixture('w1'), messages: [] });
    useSettingsStore.getState().setLlmPrefs({ source: 'openai', model: 'gpt-4o' });
    const h = stubTaskRoute();
    h.pollScript = [running(10, '正文')];
    setHarness(h);
  });

  afterEach(async () => {
    setUnauthorizedHandler(null);
    await unmountAll();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetStores();
  });
}
