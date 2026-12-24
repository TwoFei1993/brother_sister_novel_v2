/**
 * novel-chapter 轮询循环主体（useNovelTask 的纯逻辑层：无 React hook）
 *
 * 一拍一拍推进直到终态：进度回流（appendChunk 打字机）/ 翻章回填 / 终态同步与槽收束。
 * 与 hook 实例状态有关的只有「本循环是否仍是当前循环」（切书 / 卸载即作废），经 LoopHost 注入。
 *
 * 作废语义：已取消的循环在 poll 返回后 / 每个 await 后立刻退出，不碰 store、不伪造终态；
 * 回填与终态同步在写 store 前还校验「当前 store 就是目标书」（见 novelTaskLoop 的书级守卫）。
 *
 * 轮询有界：总时长上限按进度 chapterTotal 放宽；连续失败达上限判服务不可达；401 直接退出。
 * 三者都让槽 fail 给人话提示，恢复锚点保留（任务可能仍在后台跑，回页可自动恢复）。
 */
import { pollNovelProgress } from '../lib/llmTask';
import { getGenSlot, useGenerationStore, type GenerationError } from '../stores/generation';

import {
  MAX_CONSECUTIVE_FAILURES,
  POLL_MS,
  backfillStored,
  clearAnchor,
  isUnauthorized,
  loopBudgetMs,
  sleep,
  syncResultMessages,
  syncTerminalMessages,
  type ActiveLoop,
  type NovelTaskOutcome,
} from './novelTaskLoop';

/** 循环宿主：hook 实例注入的「当前循环」判定与让位（activeRef 的读写面） */
export interface LoopHost {
  /** 本循环是否仍是 hook 实例的当前循环（切书 / 卸载后 false） */
  isCurrent: (loop: ActiveLoop) => boolean;
  /** 循环结束让位（仅当仍是当前循环时调用） */
  release: (loop: ActiveLoop) => void;
}

/** 针对已有章节的任务（重写 / 加长）：半成品不能当「新一章」的底稿，失败后不保留供「继续」 */
export function dropsKeptPartial(mode: ActiveLoop['mode']): boolean {
  return mode === 'swipe' || mode === 'append' || mode === 'expand';
}

/** 失败终态是否保留半成品供「继续」：有 buffer、没有已入库的章、且任务不是针对已有章节 */
function keepPartial(loop: ActiveLoop, syncedCount: number): boolean {
  if (dropsKeptPartial(loop.mode)) return false;
  return syncedCount === 0 && (getGenSlot(loop.workId)?.buffer.length ?? 0) > 0;
}

/** 轮询循环：1.5s 一拍直到终态（抖动静默重试；cancelled 随时退出；总时长与连续失败有界）。
 *  since 一律从 0 起步；翻章检测归零重启 */
export async function runNovelLoop(loop: ActiveLoop, host: LoopHost): Promise<NovelTaskOutcome> {
  const { workId: wid, taskId } = loop;
  let since = 0;
  /** 已取消（卸载/切书）的静默退出：不碰 store、不伪造终态 */
  const bail = (): NovelTaskOutcome => ({ messages: [], stopped: false, failed: false });
  /** 让本书槽进入失败态（仅当本循环仍是当前循环；超时/不可达/401 三种有界退出共用） */
  const failLoop = (error: GenerationError): NovelTaskOutcome => {
    if (!host.isCurrent(loop)) return bail();
    if (loop.ownsSlot) useGenerationStore.getState().fail(wid, error, keepPartial(loop, 0));
    return { messages: [], stopped: false, failed: true };
  };
  try {
    for (;;) {
      if (loop.cancelled) return bail();
      await sleep(POLL_MS);
      if (loop.cancelled) return bail();
      const budget = loopBudgetMs(loop.chapterTotal);
      if (Date.now() - loop.startedAt > budget) {
        return failLoop({
          code: 'LLM_TIMEOUT',
          message: `等待超过 ${Math.round(budget / 60000)} 分钟仍未完成，已停止等待——任务可能仍在后台运行，稍后回到本书会自动恢复`,
        });
      }
      let payload: Awaited<ReturnType<typeof pollNovelProgress>>;
      try {
        payload = await pollNovelProgress(taskId, since);
      } catch (err) {
        if (loop.cancelled) return bail();
        if (isUnauthorized(err)) {
          return failLoop({ code: 'LLM_UNAUTHORIZED', message: '登录已过期，请重新登录后回到本书继续' });
        }
        loop.failures += 1;
        if (loop.failures >= MAX_CONSECUTIVE_FAILURES) {
          return failLoop({
            code: 'LLM_NET',
            message: `连续 ${MAX_CONSECUTIVE_FAILURES} 次获取不到任务进度（服务不可达或网络中断），已停止等待——任务可能仍在后台运行，稍后回到本书会自动恢复`,
          });
        }
        continue; // 单次轮询抖动静默重试（网络瞬断/服务重启间隙）
      }
      loop.failures = 0;
      if (loop.cancelled) return bail();
      if (payload.status === 'running') {
        if (payload.chapterTotal > loop.chapterTotal) loop.chapterTotal = payload.chapterTotal; // 进度拍回填总章数 → 放宽上限
        if (loop.resetting) continue; // 上一章回填中：不回流、since 保持 0
        // 进度回落（progressLen < since）有两种来源，按章序区分；两者都 since 归零、下一拍重收全文：
        // ① 翻章（章序变大）：先把已入库的上一章回填本地视图，再清空 buffer（targetMessageId 保留——入库幂等键不变）
        // ② 同章重写（首稿无效自动重试 / 续写轮后处理改写）：旧稿不清空（否则正文闪断约一拍），
        //    标记已重试，新稿到达后整体替换（深度测试实测 2026-11-26）
        if (payload.progressLen < since) {
          since = 0;
          loop.replaceNext = true;
          const chapterChanged = payload.chapterIndex > loop.chapterIndex;
          loop.chapterIndex = Math.max(loop.chapterIndex, payload.chapterIndex);
          if (loop.ownsSlot && !loop.stopRequested) {
            if (chapterChanged) {
              loop.resetting = true;
              void backfillStored(wid, payload.done)
                .catch(() => undefined) // 回填失败不阻塞：终态仍按 resultMessageIds 同步
                .finally(() => {
                  loop.resetting = false;
                  // 期间已停止/卸载/到终态：不再碰槽（停止后的半成品 buffer 要保留供「继续」）
                  if (loop.cancelled || loop.stopRequested || !host.isCurrent(loop)) return;
                  const prevTarget = getGenSlot(wid)?.targetMessageId ?? '';
                  useGenerationStore.getState().start(wid, prevTarget, '');
                });
            } else {
              useGenerationStore.getState().setRetried(wid, true);
            }
          }
          loop.onProgress?.({ done: payload.done, chapterTotal: payload.chapterTotal, phase: payload.phase });
          continue; // 本拍 progressText 是按旧 since 的越界切片，不回流
        }
        if (loop.ownsSlot && !loop.stopRequested) {
          const gen = useGenerationStore.getState();
          if (payload.progressText) {
            if (loop.replaceNext) {
              loop.replaceNext = false;
              gen.replaceBuffer(wid, payload.progressText);
            } else {
              gen.appendChunk(wid, payload.progressText);
            }
          }
          gen.setProgress(wid, { done: payload.done, chapterTotal: payload.chapterTotal, chapterIndex: payload.chapterIndex });
        }
        since = payload.progressLen;
        loop.chapterIndex = Math.max(loop.chapterIndex, payload.chapterIndex);
        loop.onProgress?.({ done: payload.done, chapterTotal: payload.chapterTotal, phase: payload.phase });
        continue;
      }
      // 终态：清恢复锚点（done/failed 都清——任务已结束，回页不再恢复）。只清指向本任务的锚点：
      // 本循环被别的任务「接管过槽」时，锚点已是别人的，不得顺手清掉
      clearAnchor(wid, taskId);
      const synced = await syncResultMessages(wid, payload.resultMessageIds ?? []);
      if (loop.cancelled) return bail(); // 取回期间卸载/切书：不写 store
      syncTerminalMessages(wid, synced);
      if (payload.status === 'done') {
        if (loop.ownsSlot && !loop.stopRequested) {
          // 正常完成：收束本书槽（buffer 清除——章节已入库由消息流渲染，避免双影）
          useGenerationStore.getState().finish(wid);
          useGenerationStore.getState().reset(wid);
        }
        // 用户已停止：槽保持 fail(null, partialKept)——buffer 保留供「继续」（D6）
        return { messages: synced, stopped: loop.stopRequested, failed: false };
      }
      // failed/lost/expired：槽 fail（含 server 原因）；已完成章已同步
      if (loop.ownsSlot) {
        useGenerationStore.getState().fail(wid, { code: 'LLM_FAILED', message: payload.error ?? '生成失败' }, keepPartial(loop, synced.length));
      }
      return { messages: synced, stopped: false, failed: true };
    }
  } finally {
    if (host.isCurrent(loop)) host.release(loop);
  }
}
