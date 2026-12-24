/**
 * 提示词组装（自 client/src/hooks/generation-pipeline.ts 拆出）：
 * - buildMacroEnv：宏环境（§5.1③，变量读 store/参数、写暂存）
 * - scanAndAssemble：世界书扫描 + 总装 + tokenize 预算校验（§5.4 超预算按比例多截历史再组装）
 * - mergeStylePresets：按风格挂载的附加预设合并进主预设栈
 */
import { summaryDelta } from '@shared/engine/prompt/novel/memory';
import type { Message } from '@shared/message';
import type { PresetAsset } from '@shared/preset';
import type { TavernPreset } from '@shared/tavern';
import type { Work } from '@shared/work';
import { DEFAULT_TARGET_CHAPTER_WORDS } from '@shared/work';

import { apiFetch } from '../../api/client';
import { tokenizeMessages, type GenerateMessage } from '../../api/llm';
import type { MacroEnv } from '../../engine/types';
import { assemblePrompt } from '../../engine/prompt/assemble';
import { applyPresetOverrides, detectPresetGroups, resolvePresetStyle } from '@shared/engine/prompt/preset-overrides';
import { pickChapterRequirement, type StyleBits } from '../../engine/prompt/novel/requirements';
import { NEW_ASSETS_HINT } from '../../engine/prompt/novel/new-assets';
import { chapterOutlineDirective, volumeOutlineDirective } from '../../lib/outline/chapters';
import { recallBlock } from '../../lib/recall';
import { skeletonBlock } from '../../lib/skeleton';
import { scanWorldInfo } from '../../engine/worldbook';
import { useSettingsStore, type LlmPrefs } from '../../stores/settings';

import {
  buildFallbackPreset,
  novelGuardPlan,
  planContext,
  summarizeDropped,
  SCAN_SETTINGS,
} from '../context-plan';
import type { AssembleTail, FittedPrompt } from '../context-plan';
import { nextChapterIndex } from '../generation-flow';
import type { AssembleAssets } from './assets';

/** 变量待写集合（{{setvar}} 的引擎外持久化暂存，生成完成后回写） */
export interface PendingVars {
  work: Map<string, string>;
  global: Map<string, string>;
}

/** 宏环境（§5.1③）：user=「作者」、char=主卡名或「小说家」；变量读走 store/参数，写进暂存 */
export function buildMacroEnv(work: Work, primaryCharName: string | undefined, pending: PendingVars): MacroEnv {
  return {
    user: '作者',
    char: primaryCharName || '小说家',
    getVar: (name, scope) => {
      // 本次组装已 setvar 的值优先（与 server assemble.ts 的变量传递修复保持一致）
      const staged = (scope === 'global' ? pending.global : pending.work).get(name);
      if (staged !== undefined) return staged;
      return scope === 'global'
        ? useSettingsStore.getState().config?.globalVariables?.[name]
        : work.settings.variables?.[name];
    },
    setVar: (name, value, scope) => {
      (scope === 'global' ? pending.global : pending.work).set(name, value);
    },
    scope: 'work',
  };
}

/** 世界书扫描 + 总装 + tokenize 预算校验（§5.4：超预算按比例多截历史再组装） */
export async function scanAndAssemble(
  work: Work,
  messages: Message[],
  tail: AssembleTail,
  assets: AssembleAssets,
  env: MacroEnv,
  prefs: LlmPrefs,
): Promise<FittedPrompt> {
  const scan = scanWorldInfo({
    books: assets.worldbooks,
    // 扫描池 = 本轮注入文本（最新，必扫）+ 历史消息（最近的在前，与酒馆扫描深度语义一致）
    chatTexts: [tail.text, ...[...messages].reverse().map((m) => m.content)].filter(Boolean),
    settings: SCAN_SETTINGS,
    macroEnv: env,
  });
  // 预算默认拉满（M3 百万级上下文；过小预算会截掉前文致续写脱节，用户显式设置仍优先）
  const maxContext = prefs.maxContext ?? 65536; // 与 DEFAULT_PREFS 同步（1M 旧默认=不裁剪，prefill 拖慢生成）
  const maxTokens = prefs.maxTokens ?? 8192;
  const budget = Math.max(0, maxContext - maxTokens);

  // 防失忆（§5.3 滚动摘要）：预算切出的最旧部分压缩成摘要注入（增量游标 summaryUpTo 防重复）
  const plan = planContext(messages, budget);
  let summary = work.settings.rollingSummary;
  const newTexts = summaryDelta(plan.dropped, summary, work.settings.summaryUpTo);
  if (newTexts.length > 0) {
    const fresh = await summarizeDropped(prefs, summary, newTexts);
    if (fresh !== null) {
      summary = fresh;
      // best-effort 持久化（失败仅影响本会话，下次生成会重新摘要）
      try {
        await apiFetch(`/api/works/${work.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            revision: work.revision,
            settings: { ...work.settings, rollingSummary: fresh, summaryUpTo: plan.dropped.length },
          }),
        });
      } catch {
        /* 摘要照常用于本次组装 */
      }
    }
  }

  let history = plan.kept;
  const targetWords = work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS; // 兜底主提示词与末尾写作要求共用
  // 基调与文风执行位（用户反馈①）：解析作品设置的基调/文风为写法级指令，注入要求块最前（最高优先级）
  // 主预设（兜底预设仅用于无绑定时）：条目按书覆盖与文风提权都基于它
  const basePreset = assets.preset ?? buildFallbackPreset(tail.kind, work.settings.chatReplyLength ?? 'medium', targetWords);
  const styleBits: StyleBits = {
    tones: [...work.settings.storyTones, work.settings.customStoryTone].filter(Boolean),
    style: (work.settings.customWritingStyle || '').trim(), // 自定义文风原文
    writingStyle: work.settings.writingStyle, // 内置风格：写法级指令见 WRITING_STYLE_GUIDE（单一事实源）
    // 主预设里本书所选文风的正文，提权到要求块最高优先级区
    presetStyle: resolvePresetStyle(detectPresetGroups(basePreset), work.settings.presetPromptOverrides, env),
  };
  // 章节大纲联动（一键导入大纲）：第 N 章有预设大纲时 directive 末尾追加本章要点（仅进提示词，入库 directive 保持原指令）
  const outlineHint =
    tail.kind === 'directive'
      ? chapterOutlineDirective(work.settings.chapterOutlines, nextChapterIndex(messages))
      : '';
  // 分卷规划联动（卷规划层）：第 N 章按 startChapter 定位所属卷，追加本卷主线（仅进提示词）
  const volumeHint =
    tail.kind === 'directive'
      ? volumeOutlineDirective(work.settings.volumeOutlines, nextChapterIndex(messages))
      : '';
  // 远距记忆检索（P2-1）：被预算裁掉的最旧章节按当前指令相关性召回 top3 窗口（仅 novel，仅进提示词）
  const recallHint =
    tail.kind === 'directive' && plan.dropped.length > 0
      ? recallBlock(
          [tail.text, ...messages.slice(-2).map((m) => m.content)].join('\n'),
          plan.dropped.map((m) => m.content).join('\n\n'),
        )
      : '';
  // 章节骨架兜底（失忆修复）：LLM 摘要失败（上游不稳）时被裁章节会在上下文完全消失——
  // 骨架块纯本地压缩（标题+首段）永不在场失败，与摘要/回忆并存（仅进提示词）
  const skeletonHint =
    tail.kind === 'directive' && plan.dropped.length > 0 ? skeletonBlock(plan.dropped) : '';
  // 按风格挂载的附加预设（用户需求：通用预设常驻+风格预设按需）合并进主预设栈：
  // 附加预设的 prompts 追加到主栈尾部（identifier 唯一化防冲突），风格细则贴近生成点生效
  // 主预设条目按书覆盖（文风/基调/附加分组）：先应用本书的覆盖表，再叠加附加预设
  const presetGroups = detectPresetGroups(basePreset);
  const preset = await mergeStylePresets(
    work,
    applyPresetOverrides(basePreset, presetGroups, work.settings.presetPromptOverrides),
    prefs,
  );
  // 输出守卫（novel）在 tokenize 校验之后追加：预算需预留其开销（novelGuardPlan 见 context-plan）；
  // 续写轮用「无缝续写」守卫变体（反馈③：常规守卫的「第一行输出标题」会诱发模型重新开章）
  const guardPlan =
    tail.kind === 'directive'
      ? novelGuardPlan(targetWords, tail.continuation === true)
      : { allowance: 0, withGuard: (msgs: GenerateMessage[]): GenerateMessage[] => msgs };
  for (;;) {
    const result = assemblePrompt({
      preset,
      cards: assets.cards,
      bios: assets.bios, // 人物小传（作者手写）随卡注入人设块
      // §4.4 卡覆盖预设开关：作品级设置，缺省视为开（与酒馆一致）
      allowCardOverride: work.allowCardOverride !== false,
      worldbookScan: scan,
      workSettings: work.settings,
      ...(summary ? { summary } : {}),
      history,
      ...(tail.kind === 'directive'
        ? {
            // NEW_ASSETS_HINT 仅在有真实指令的章追加：空指令（⚡连写推进章）保持纯净，
            // 避免「剧情指引：」裸前缀被 hint 撑出（batch 测试锁定的语义）
            directive: tail.text + volumeHint + outlineHint + recallHint + skeletonHint + (tail.text ? NEW_ASSETS_HINT : ''),
            // 要求块选择（pickChapterRequirement，requirements.ts 可单测）：续写轮「无缝续写」变体
            // （反馈③：不要求章标题、禁止重新开章）> 扩写轮「本章加长」变体 > 常规轮
            chapterRequirement: pickChapterRequirement({
              continuation: tail.continuation,
              expandChapter: tail.expandChapter,
              segment: tail.segment,
              continueRemaining: tail.continueRemaining,
              targetWords,
              format: work.settings.format,
              progress: {
                chapter: nextChapterIndex(messages),
                total: work.settings.desiredChapterCount,
              },
              styleBits,
            }),
          }
        : { userMessage: tail.text }),
      macroEnv: env,
      budgetTokens: budget,
      regexScripts: assets.regexScripts, // promptOnly 生成轨（静态块进上下文前应用）
    });
    const assembled: GenerateMessage[] = result.messages.map((m) => ({
      role: m.role,
      ...(m.name ? { name: m.name } : {}),
      content: m.content,
    }));
    if (history.length === 0) {
      return { messages: guardPlan.withGuard(assembled), promptTokens: result.usage.promptTokens, truncated: result.usage.truncated, activatedIds: result.activatedIds };
    }
    const { count } = await tokenizeMessages(prefs.source, prefs.model || undefined, assembled);
    if (count <= budget - guardPlan.allowance) {
      return { messages: guardPlan.withGuard(assembled), promptTokens: count, truncated: result.usage.truncated, activatedIds: result.activatedIds };
    }
    // 超预算：按超量比例估算截断条数（至少 1 条），截掉最旧后重新组装校验
    const perMsg = count / Math.max(1, assembled.length);
    const drop = Math.min(history.length, Math.max(1, Math.ceil((count - budget) / perMsg)));
    history = history.slice(drop);
  }
}

/**
 * 按风格挂载的附加预设（stylePresetIds）合并进主预设栈（用户需求：通用预设常驻 +
 * 风格预设按需，选好后用户确认写入 stylePresetIds）：
 * - 附加预设的每个 prompt 追加到主栈尾部，identifier 前缀唯一化防冲突；
 * - enabled 跟随附加预设自身 prompt_order，主栈顺序不被打乱（附加块贴近生成点生效）。
 * 任一附加预设拉取失败静默跳过（不影响主预设生成）。
 */
export async function mergeStylePresets(work: Work, base: TavernPreset, prefs: LlmPrefs): Promise<TavernPreset> {
  const ids = work.settings.stylePresetIds ?? [];
  if (ids.length === 0) return base;
  const extras = await Promise.all(
    ids.map((presetId) => apiFetch<PresetAsset>(`/api/presets/${presetId}`).catch(() => null)),
  );
  const prompts = [...base.prompts];
  const baseOrder = base.prompt_order?.[0]?.order ?? [];
  const order = [...baseOrder];
  for (const asset of extras) {
    if (!asset) continue;
    const list = asset.raw.prompt_order?.[0]?.order ?? [];
    for (const entry of list) {
      const src = asset.raw.prompts.find((x) => x.identifier === entry.identifier);
      if (!src || !src.content?.trim()) continue;
      const uid = `sty${asset.id.slice(0, 6)}-${src.identifier}`;
      if (order.some((o) => o.identifier === uid)) continue;
      prompts.push({ ...src, identifier: uid });
      order.push({ identifier: uid, enabled: entry.enabled });
    }
  }
  return { ...base, prompts, prompt_order: [{ character_id: 100001, order }] };
}
