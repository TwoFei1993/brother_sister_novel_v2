/**
 * novel-chapter 后台任务 hook（2026-11-21 M2 Chunk 4：书页章节生成切换 server 任务）
 *
 * 提交（per-work 防重入；409 GEN_BUSY → 槽 fail「该书已有生成任务进行中」）→ 1.5s 增量轮询
 * （progressText → appendChunk 打字机视图回流）→ 终态：按 resultMessageIds 拉取入库消息
 * upsertLocal 同步本地视图（done/failed 都同步——failed 亦携带已完成章，D6）；done 且非用户
 * 停止 → finish+reset 收束本书槽。
 *
 * stop()：POST cancel + 槽 fail(null, partialKept)（UI 立即可交互；server 当前段跑完即停——D6；
 * 轮询继续到终态，已完成章仍同步本地；buffer 保留供「继续」）。
 *
 * 页面切换恢复：恢复锚点（novelTaskSlotKey(workId) 的 localStorage 值，见 novelTaskLoop）记
 * taskId 与任务 mode，mount/workId 变化时重启轮询（任务在 server 继续）。恢复统一 since=0 重收
 * 当前章全文：不推断 server 端 progress.text 与本地 buffer 的对齐（续写轮 finalize 会重写 text、
 * 翻章边界难判定），上一章已入库不丢——切页回来当前章从头回放一遍是可接受取舍。接管时旧 buffer
 * 暂留、首拍全文整体替换（不拼接）。
 *
 * 卸载 / 切书即作废当前循环：已取消的循环在 poll 返回后 / 每个 await 后立刻退出，不碰 store。
 * 提交请求在途时卸载 / 切书：POST 返回后按「生命周期代际」判断——代际变了本实例就放弃接管
 * （不设 taskId、不起循环、不碰 store），锚点保留，任务在服务端继续跑，回页由恢复 effect 接管。
 *
 * 恢复时接管槽的时机：槽不存在 / 流式中 / 客户端判失败（不可达、超时、401——任务其实还在跑
 * 或已做完，终态必须收束槽，否则「服务不可达」与「继续」一直挂着）；用户主动停止的槽不接管
 * （半成品保留供「继续」，轮询只做终态同步）。重写 / 加长已有章节的任务例外：其半成品不能当
 * 「新一章」的底稿，任何路径下都不保留「继续」。
 *
 * 纯逻辑（常量 / 预算 / 守卫 / 锚点 / 取回回填 / 类型与构造）见 novelTaskLoop.ts，
 * 轮询循环主体见 novelTaskRunner.ts。
 */
import { useCallback, useEffect, useRef } from 'react';

import { cancelTask, submitNovelChapter } from '../lib/llmTask';
import { getGenSlot, useGenerationStore } from '../stores/generation';
import { useSettingsStore } from '../stores/settings';

import { toGenerationError } from './generation-flow';
import {
  buildSubmitBody,
  clearAnchor,
  newLoop,
  onAnchorWritten,
  readAnchor,
  writeAnchor,
  type ActiveLoop,
  type NovelTaskAnchor,
  type NovelTaskOutcome,
  type NovelTaskRunInput,
} from './novelTaskLoop';
import { dropsKeptPartial, runNovelLoop, type LoopHost } from './novelTaskRunner';

// 槽键与入参/终局类型原在此文件导出（BatchGenerateDialog 等外部引用），移至 novelTaskLoop 后原位再导出
export { novelTaskSlotKey, type NovelTaskRunInput, type NovelTaskOutcome } from './novelTaskLoop';

export function useNovelTask(workId?: string | null) {
  const activeRef = useRef<ActiveLoop | null>(null);
  /** 生命周期代际：卸载 / 切书的 cleanup 里 +1。提交在途的请求返回后据此判断「本实例还该不该接管」 */
  const epochRef = useRef(0);
  /** hook 当前绑定的书（render 时同步）：切书在 render 后立即可见，比 effect cleanup 更早 */
  const boundWorkIdRef = useRef(workId);
  boundWorkIdRef.current = workId;

  const runLoop = useCallback(
    (loop: ActiveLoop): Promise<NovelTaskOutcome> =>
      runNovelLoop(loop, {
        isCurrent: (l) => activeRef.current === l,
        release: (l) => {
          if (activeRef.current === l) activeRef.current = null;
        },
      } satisfies LoopHost),
    [],
  );

  /** 提交任务并轮询至终态（返回入库消息；失败/409 返回空 messages 且错误已进槽） */
  const submitAndWait = useCallback(
    async (input: NovelTaskRunInput): Promise<NovelTaskOutcome> => {
      const { work } = input;
      const gen = useGenerationStore.getState();
      const prefs = useSettingsStore.getState().llmPrefs;
      if (gen.slots[work.id]?.streaming) return { messages: [], stopped: false, failed: false }; // per-work 防重入
      if (!prefs.model) {
        gen.fail(work.id, { code: 'LLM_NOMODEL', message: '请先在设置页选择模型' }, false);
        return { messages: [], stopped: false, failed: true };
      }
      const epoch = epochRef.current;
      const boundWorkId = boundWorkIdRef.current;
      const anchor: NovelTaskAnchor = { taskId: '', mode: input.mode, ...(input.targetId ? { targetId: input.targetId } : {}) };
      gen.start(work.id, input.targetId ?? '', '');
      let taskId: string;
      try {
        taskId = await submitNovelChapter(buildSubmitBody(input, prefs));
      } catch (err) {
        if ((err as { status?: number }).status === 409) {
          gen.fail(work.id, { code: 'GEN_BUSY', message: '该书已有生成任务进行中' }, false);
        } else {
          gen.fail(work.id, toGenerationError(err), false);
        }
        // 提交失败=任务未创建：槽收束。恢复锚点不动——它若存在，指向的是别的仍在跑 / 待同步的任务
        // （409 正是「该书已有任务」），清掉会让回页无法恢复
        return { messages: [], stopped: false, failed: true };
      }
      // POST 在途期间卸载 / 切书 / 已有别的循环：本实例放弃接管。任务已在服务端创建——锚点保留，
      // 回页（或已回页的实例收到锚点通知）由恢复 effect 接管
      if (epochRef.current !== epoch || boundWorkIdRef.current !== boundWorkId || activeRef.current) {
        writeAnchor(work.id, { ...anchor, taskId });
        return { messages: [], stopped: false, failed: false };
      }
      gen.setTaskId(work.id, taskId);
      const loop = newLoop(taskId, work.id, true, input.chapters ?? 1, input.onProgress, input.mode);
      activeRef.current = loop; // 先占住再写锚点：锚点通知到达时恢复 effect 见「已有循环」不再起第二条
      writeAnchor(work.id, { ...anchor, taskId });
      try {
        return await runLoop(loop);
      } catch (err) {
        // 轮询循环自身异常（如终态取回请求失败）：按失败收束槽
        gen.fail(work.id, toGenerationError(err), false);
        return { messages: [], stopped: false, failed: true };
      } finally {
        gen.setTaskId(work.id, undefined);
      }
    },
    [runLoop],
  );

  /** 停止：POST cancel + 槽 fail(null, partialKept)（轮询继续到终态，已完成章仍同步——D6） */
  const stop = useCallback((): void => {
    const loop = activeRef.current;
    if (!loop || loop.stopRequested) return;
    loop.stopRequested = true;
    void cancelTask(loop.taskId).catch(() => undefined);
    if (loop.ownsSlot) {
      const buffered = (getGenSlot(loop.workId)?.buffer.length ?? 0) > 0;
      useGenerationStore.getState().fail(loop.workId, null, buffered && !dropsKeptPartial(loop.mode));
    }
  }, []);

  // 卸载 / 切书即作废当前循环——独立的、始终返回 cleanup 的 effect（本页提交与恢复路径统一）。
  // 恢复 effect 在「已有循环」时不动作，此前本页 submitAndWait 提交的循环无人作废：孤儿循环继续
  // 轮询，翻章回填/终态同步把旧书章节 upsertLocal 进新打开的书。代际同时 +1，提交在途的请求返回后自知失效。
  useEffect(() => {
    return () => {
      epochRef.current += 1;
      const cur = activeRef.current;
      if (cur) {
        cur.cancelled = true;
        activeRef.current = null;
      }
    };
  }, [workId]);

  // mount / 切书恢复：恢复锚点有 taskId → 重启轮询（页面切换/刷新安全，任务在 server 继续）。
  // 旧循环已由上方 effect 作废并清空 activeRef——绝不双循环双回流。
  useEffect(() => {
    if (!workId) return;
    const resume = (): void => {
      if (activeRef.current) return; // 已有循环（恢复 / 本页提交）在跑
      const anchor = readAnchor(workId);
      if (!anchor) return;
      const slot = getGenSlot(workId);
      // 重写 / 加长任务的半成品永不供「继续」：用户停止后切页再回来不得复活它
      if (anchor.mode && dropsKeptPartial(anchor.mode)) useGenerationStore.getState().dropKeptPartial(workId);
      // 客户端判失败的槽（已停、带错误）要接管：任务其实还在跑或已做完，不接管的话终态收束不了槽，
      // 「服务不可达」与「继续」会一直挂着。用户主动停止（error=null）的槽不接管：buffer 原样保留
      const clientFailed = slot !== undefined && !slot.streaming && slot.error !== null;
      const ownsSlot = !slot || slot.streaming || clientFailed;
      const loop = newLoop(anchor.taskId, workId, ownsSlot, 1, undefined, anchor.mode ?? null); // 恢复路径不知章数：先按 1 章，进度拍回填
      if (ownsSlot) {
        // 恢复统一 since=0 重收当前章全文（缝②）。上一会话已收到的 buffer 先留着——回页首拍恰逢失败终态时
        // 半成品不至于丢（仍可供「继续」）；首拍全文到达后整体替换而不是追加，不会拼出重复正文
        const keptBuffer = slot?.buffer ?? '';
        useGenerationStore.getState().start(workId, slot?.targetMessageId ?? '', keptBuffer);
        useGenerationStore.getState().setTaskId(workId, anchor.taskId);
        loop.replaceNext = keptBuffer !== '';
      }
      activeRef.current = loop;
      void runLoop(loop).catch(() => undefined);
    };
    resume();
    // 回页早于提交请求返回：挂载那一刻锚点还没出现，旧实例事后写入时在此立刻接管
    return onAnchorWritten((id) => {
      if (id === workId) resume();
    });
  }, [workId, runLoop]);

  return { submitAndWait, stop };
}
