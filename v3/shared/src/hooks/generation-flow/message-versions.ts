/**
 * 生成流入库消息与版本构造（自 shared/src/hooks/generation-flow.ts 拆出，§4.2 消息构造）：
 * - buildChapterMessage：章节入库消息（assistant /「小说家」/ swipes=[首版本 v1]）
 * - appendSwipe / forkManualVersion：AI 重 roll 新版本 / 「手改」复制版本
 * - MAX_SWIPES / swipeLimitError：候选上限（前端控制）
 * - historyBeforeTarget：swipe 重 roll 的组装上下文
 */
import {
  aiVersion,
  manualVersion,
  manualVersionName,
  nextAiVersionName,
  randomUUIDSafe,
  type DetectedAsset,
  type Message,
  type MessageExtra,
} from '@shared/message';

import type { GenerationError } from './errors';

export interface ChapterMessageInput {
  content: string;
  title: string;
  chapterIndex: number;
  directive?: string;
  model?: string;
  /** 指定消息 id（重生成覆盖语义：重试携带首次消息 id，按 messageId 幂等覆盖落库行）；缺省新生成 */
  id?: string;
  /** tokenize 实测的提示词 token 数（审计进 extra.tokenCount） */
  promptTokens: number;
  generationMs: number;
  statusSnapshot?: Record<string, string | number>;
  activatedEntries?: string[];
  /** 模型思考流原文（用户反馈⑨；审计进 extra.rawThinking，前端折叠展示） */
  rawThinking?: string;
  /** 本章新素材检测清单（P2.2 side-channel；进 extra.newAssets 供前端确认绑定） */
  newAssets?: DetectedAsset[];
}

/** 构造入库消息（§4.2）：assistant /「小说家」/ swipes=[首版本 v1] / chapter 元数据 */
export function buildChapterMessage(input: ChapterMessageInput): Message {
  const extra: MessageExtra = {
    model: input.model,
    tokenCount: input.promptTokens,
    generationMs: input.generationMs,
    ...(input.statusSnapshot ? { statusSnapshot: input.statusSnapshot } : {}),
    ...(input.activatedEntries ? { activatedEntries: input.activatedEntries } : {}),
    ...(input.rawThinking ? { rawThinking: input.rawThinking } : {}),
    ...(input.newAssets && input.newAssets.length > 0 ? { newAssets: input.newAssets } : {}),
  };
  const createdAt = Date.now();
  return {
    id: input.id ?? randomUUIDSafe(),
    role: 'assistant',
    name: '小说家',
    content: input.content,
    createdAt,
    swipes: [aiVersion(input.content, 'v1', createdAt)],
    swipeId: 0,
    chapter: { index: input.chapterIndex, title: input.title },
    ...(input.directive ? { directive: input.directive } : {}),
    extra,
  };
}

/** swipe 重生成：新版本（AI，自动命名）push 进既有消息并切换指向（同 id 幂等 upsert） */
export function appendSwipe(target: Message, content: string, extra: MessageExtra): Message {
  const version = aiVersion(content, nextAiVersionName(target.swipes.map((v) => v.name)));
  return {
    ...target,
    content,
    swipes: [...target.swipes, version],
    swipeId: target.swipes.length,
    extra: { ...target.extra, ...extra },
  };
}

/**
 * 「生成新的版本并手改」（安卓 app Phase1）：复制当前版本全部内容为新版本（origin='手改'，
 * 命名「<基底名>手改M」），切换指向新版本；正文由作者在编辑器里继续修改后手动保存。
 */
export function forkManualVersion(target: Message): Message {
  const base = target.swipes[target.swipeId];
  if (!base) return target;
  const version = manualVersion(
    base.content,
    manualVersionName(base.name, target.swipes.map((v) => v.name)),
  );
  const swipes = [...target.swipes, version];
  return { ...target, content: version.content, swipes, swipeId: swipes.length - 1 };
}

/** 版本上限（前端控制；server MessageSchema 保持宽松不设限，review #13）；手改版本占同一数组 */
export const MAX_SWIPES = 50;

/** 候选满额错误（swipeRegenerate 追加前检查；上限调整只需改 MAX_SWIPES） */
export function swipeLimitError(): GenerationError {
  return { code: 'SWIPE_LIMIT', message: `候选已达上限（${MAX_SWIPES}），请先清理` };
}

/**
 * swipe 重 roll 的组装上下文：目标消息之前的部分（review #10）。
 * 被重 roll 消息的旧候选不进上下文；目标不在列表（已刷新等）→ 全量兜底。
 */
export function historyBeforeTarget(messages: Message[], targetId: string): Message[] {
  const idx = messages.findIndex((m) => m.id === targetId);
  return idx === -1 ? messages : messages.slice(0, idx);
}
