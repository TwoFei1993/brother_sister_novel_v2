/**
 * M2 Task 3.2 测试：orchestrateNovelChapters 章节编排移植语义。
 * fixture 书落临时 DATA_DIR（novel-gen-assemble.test.ts 同款隔离模式）；
 * 上游 LLM 经全局 fetch mock 按脚本序列应答（SSE 流式 / JSON 非流式按请求体分流）。
 * 覆盖：分段拼接 / 截断续写 ≤4 轮 / meta 重试 / 重放回滚 / swipe 候选 / 取消段间与章间 /
 * 章失败不入库已入库保留 / 多章链 outline / 润色生效与失败静默 / continue / append / expand / 书已删除。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defaultNovelSettings, type NovelSettings, type Work } from '@shared/work';
import type { Message } from '@shared/message';
import { META_ONLY_PLACEHOLDER } from '@shared/engine/prompt/postprocess';
import { META_RETRY_SUFFIX, MAX_TRUNCATE_ROUNDS } from '@shared/hooks/novel-constants';

import { orchestrateNovelChapters, type OrchestrateInput, type TaskProgress } from '../services/novel-gen/orchestrate';
import { upsertMessageInternal } from '../routes/works/messages';
import { readWork, worksDir } from '../routes/works/works';
import { readAll, rewriteAll } from '../storage/jsonl';
import { writeJsonAtomic, readJson } from '../storage/store';

let root = '';

export const WID = 'w-orch-1';

/** 编排 prefs（thinking 缺省=开；polishModel 等测试按需附加） */
export const PREFS = { source: 'openai' as const, model: 'm3' };

export function mkWork(settings: Partial<NovelSettings> = {}, overrides: Partial<Work> = {}): Work {
  return {
    id: WID,
    revision: 1,
    title: '编排测试书',
    mode: 'novel',
    genre: '兄妹',
    characterIds: [],
    worldbookIds: [],
    factionIds: [],
    itemIds: [],
    presetId: '',
    regexScriptIds: [],
    settings: { ...defaultNovelSettings, targetChapterWords: 2000, ...settings },
    voiceMap: {},
    stats: { messageCount: 0, chapterCount: 0, charCount: 0 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } as Work;
}

export async function seedWork(work: Work): Promise<void> {
  await writeJsonAtomic(join(worksDir(), work.id, 'work.json'), work);
}

/** messages.jsonl 路径（与 messages.ts 同一布局） */
export function messagesPath(id: string): string {
  return join(worksDir(), id, 'messages.jsonl');
}

/** 章节消息最小构造 */
export function chapterMsg(id: string, index: number, content: string): Message {
  return {
    id,
    role: 'assistant',
    name: '小说家',
    content,
    createdAt: 1,
    swipes: [{ id: `${id}-v1`, name: 'v1', content, origin: 'ai', createdAt: 1 }],
    swipeId: 0,
    chapter: { index, title: `第${index}章` },
    extra: {},
  };
}

export async function seedMessages(msgs: Message[]): Promise<void> {
  await rewriteAll(messagesPath(WID), msgs);
}

export async function readMessages(): Promise<Message[]> {
  return readAll<Message>(messagesPath(WID));
}

// ---------- 上游 mock：按脚本序列应答（SSE 流式 / JSON 非流式按请求体分流） ----------

interface ScriptEntry {
  /** 流式正文 */
  sse?: { text: string; finish?: string };
  /** 非流式 JSON 正文（润色/抽取） */
  json?: string;
  finish?: string;
  /** 非 200 响应（瞬态失败用） */
  status?: number;
}

export let calls: Array<Record<string, unknown>> = [];
let script: ScriptEntry[] = [];

export function sseResponse(text: string, finish: string): Response {
  const frames = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`,
    'data: [DONE]\n\n',
  ];
  const stream = new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

/**
 * 装载脚本化上游 mock（越界调用重复末项）。
 * onCall：第 idx 号调用应答后的副作用（cancel 置位等）；gate：指定序号调用前挂起（runner e2e 用）。
 */
export function mockUpstream(
  entries: ScriptEntry[],
  opts: { onCall?: (idx: number) => void; gate?: { at: number; hold: Promise<void> } } = {},
): void {
  calls = [];
  script = entries;
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (_url: unknown, init?: { body?: string }) => {
      const idx = calls.length;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push(body);
      if (opts.gate && idx === opts.gate.at) await opts.gate.hold;
      const entry = script[Math.min(idx, script.length - 1)];
      const res =
        entry.status !== undefined
          ? new Response('boom', { status: entry.status })
          : entry.json !== undefined
            ? new Response(JSON.stringify({ choices: [{ message: { content: entry.json }, finish_reason:entry.finish }] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              })
            : sseResponse(entry.sse?.text ?? '', entry.sse?.finish ?? 'stop');
      opts.onCall?.(idx);
      return res;
    }),
  );
}

/** 进度事件收集器 */
export function makeProgressSink(): { events: TaskProgress[]; onProgress: (p: TaskProgress) => void } {
  const events: TaskProgress[] = [];
  return { events, onProgress: (p) => events.push(p) };
}

/** orchestrate 入参快捷封装 */
export async function runOrchestrate(extra: Partial<OrchestrateInput>): Promise<Awaited<ReturnType<typeof orchestrateNovelChapters>>> {
  const { events, onProgress } = makeProgressSink();
  return orchestrateNovelChapters({
    workId: WID,
    prefs: PREFS,
    mode: 'chapter',
    directive: '写第一章',
    chapters: 1,
    outline: false,
    isCancelled: () => false,
    onProgress,
    ...extra,
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'v3-novel-gen-orchestrate-'));
  process.env.DATA_DIR = root;
  await writeFile(join(root, 'secrets.json'), JSON.stringify({ openai: { apiKey: 'mock-key' }, zhipu:{apiKey:'mock-review'} }), 'utf8');
  await seedWork(mkWork());
  await seedMessages([]);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.LLM_TASK_RETRY_DELAYS_MS;
  await rm(root, { recursive: true, force: true });
});
