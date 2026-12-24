/**
 * 书内「全书策划对话」（反馈：毫无头绪也能聊大纲——每书独立会话，零章节即可开聊）。
 *
 * - 聊世界观/主角/势力/大纲 → 出策划案卡 → 「一键应用到资料」（写 settings + 建角色卡/世界书并绑定）
 * - 「🗂 历史」抽屉：每次应用的版本快照可回滚（改错了能找回之前的所有版本）
 * - 上下文持久化（localStorage 按 workId），离开页面再回来聊天记录不丢
 * - 视图件在 ./book-outline-chat/（历史抽屉 / 聊天流 / 策划案卡 / 输入区），本文件只留会话、后台任务与应用的编排
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { History, MessageSquarePlus, Sparkles } from 'lucide-react';

import { submitTask, taskPending, peekResult, consumeResult } from '../../../../lib/llmTask';
import { useSettingsStore } from '../../../../stores/settings';
import type { Work } from '@shared/work';

import {
  archiveChat,
  bookPlannerMessages,
  listArchived,
  loadChat,
  loadHistory,
  proposalToSlice,
  pushHistory,
  saveChat,
  takeArchived,
  type AppliedVersion,
  type BookTurn,
} from '../../../planner/book-planner';
import { parsePlannerReply, type PlannerProposal } from '../../../planner/planner-llm';
import { applyProposalToBook, restoreBookSlice, type ApplyStage } from './book-outline-apply';
import ChatComposer from './book-outline-chat/ChatComposer';
import ChatTranscript from './book-outline-chat/ChatTranscript';
import HistoryPanel from './book-outline-chat/HistoryPanel';
import ProposalCard from './book-outline-chat/ProposalCard';
import { applyStageText, buildPlannerSystem, strip } from './book-outline-chat/outline-chat-helpers';
import { createOutlinePollChain } from './book-outline-chat/outline-poll-chain';

interface Props {
  work: Work;
  /** 应用/回滚成功回调（宿主同步 workStore，切「资料」即可见） */
  onApplied: (w: Work) => void;
  /** 应用成功后跳去写正文（宿主切分区；缺省不显示入口） */
  onGoWrite?: () => void;
}

export default function BookOutlineChat({ work, onApplied, onGoWrite }: Props) {
  const prefs = useSettingsStore((s) => s.llmPrefs);
  const initial = useMemo(() => loadChat(work.id), [work.id]);
  const [turns, setTurns] = useState<BookTurn[]>(initial.turns);
  const [proposal, setProposal] = useState<PlannerProposal | null>(initial.proposal);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [aiStage, setAiStage] = useState<ApplyStage | null>(null);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [histOpen, setHistOpen] = useState(false);
  const [archived, setArchived] = useState(() => listArchived(work.id));
  const history = useMemo(() => loadHistory(work.id), [work.id, appliedMsg]);
  const listRef = useRef<HTMLDivElement>(null);

  // —— 后台任务（切出 App 继续生成）：策划对话在 server 执行，回来消费结果 ——
  const slot = `book-outline-${work.id}`;
  /** 轮询链（按槽分：防重入 + 卸载即失效，见 ./book-outline-chat/outline-poll-chain） */
  const chain = useMemo(() => createOutlinePollChain(slot), [slot]);
  /** 最新会话镜像（异步回调防闭包旧值） */
  const latestRef = useRef({ turns, proposal });
  latestRef.current = { turns, proposal };
  /** 本轮回复是否待应用（防多轮询链解冻后重复消费同一条回复） */
  const applyGuardRef = useRef(false);
  /** 等待中的用户输入（失败回滚重填草稿） */
  const lastSentRef = useRef('');

  /** 应用 AI 回复（防重入；由轮询链/恢复路径调用）。迭代轮「只输出变动部分」协议：
   *  解析时带当前基准（占位回填 + 缺失字段继承基准），无变更时保持原策划案 */
  function applyReplyOnce(raw: string): void {
    // 无论应用还是被拒，都清掉结果槽：waitAndStore 已把结果写回——不清的话，切分区再切回（重新挂载）
    // 或第二条轮询链被拒之后，残留结果会被再应用一遍，对话里多出一条重复的 AI 回复
    consumeResult(slot);
    if (!applyGuardRef.current) return;
    applyGuardRef.current = false;
    const prev = latestRef.current;
    const parsed = parsePlannerReply(strip(raw), prev.proposal);
    if (!parsed) {
      commit({ turns: [...prev.turns, { role: 'assistant' as const, text: strip(raw) || '（空回复）' }], proposal: prev.proposal });
    } else {
      const aiTurn: BookTurn = { role: 'assistant' as const, text: parsed.reply, questions: parsed.questions };
      commit({ turns: [...prev.turns, aiTurn], proposal: parsed.proposal ?? prev.proposal });
    }
    scrollBottom();
  }

  /** 轮询链（页面冻结断点安全：server 任务继续跑，切回时 resume 重启；在途时不重入） */
  function resumeOutlineTask(): void {
    const started = chain.resume({
      onReply: applyReplyOnce,
      onFail: (err) => {
        setError(err instanceof Error ? err.message : '请求失败，请重试');
        // 失败回滚（巡检语义）：撤掉等待中的用户轮，草稿还原
        const prev = latestRef.current;
        commit({ turns: prev.turns.slice(0, -1), proposal: prev.proposal });
        setInput(lastSentRef.current);
        scrollBottom();
      },
      onSettled: () => setBusy(false),
    });
    if (started) setBusy(true);
  }

  // mount / 切回可见：消费已完成结果（上次切出期间完成的）+ 续跑 pending 轮询
  useEffect(() => {
    chain.revive();
    const done = consumeResult(slot);
    if (done !== null) {
      applyGuardRef.current = true; // 首次恢复强制应用（guard 初始 false 会拦）
      applyReplyOnce(done);
    } else {
      applyGuardRef.current = peekResult(slot) !== null || taskPending(slot);
    }
    resumeOutlineTask();
    const onVis = (): void => {
      if (document.visibilityState !== 'visible') return;
      const d = consumeResult(slot);
      if (d !== null) applyReplyOnce(d);
      else resumeOutlineTask();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      chain.dispose(); // 卸载后在途链完成不再应用（结果留在槽里，下次挂载消费）
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work.id, chain]);

  function scrollBottom(): void {
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
  }

  function commit(next: { turns: BookTurn[]; proposal: PlannerProposal | null }): void {
    saveChat(work.id, next);
    setTurns(next.turns);
    setProposal(next.proposal);
  }

  const system = buildPlannerSystem(work);

  async function send(rawText: string): Promise<void> {
    const text = rawText.trim();
    if (!text || busy) return;
    setInput('');
    setError(null);
    const history = [...turns, { role: 'user' as const, text }];
    commit({ turns: history, proposal });
    scrollBottom();
    // 提交后台任务（切出 App 生成继续）：server 执行 + 轮询，锁屏/切后台安全
    try {
      await submitTask(slot, {
        source: prefs.source,
        model: prefs.model,
        messages: bookPlannerMessages(system, history, text, proposal),
        params: {
          max_tokens: prefs.thinking !== false ? 32000 : 16000,
          temperature: 0.8,
        },
        thinking: prefs.thinking !== false,
        label: '书籍策划',
      });
    } catch (err) {
      // 提交失败回滚（巡检语义）：恢复到发送前状态 + 草稿还原 + 临时错误条
      commit({ turns, proposal });
      setInput(text);
      setError(err instanceof Error ? err.message : '请求失败，请重试');
      scrollBottom();
      return;
    }
    applyGuardRef.current = true;
    lastSentRef.current = text;
    resumeOutlineTask();
  }

  /** 🆕 新对话：当前会话有实质内容则先存档（可恢复），再开空白会话（策划案一并清空） */
  function startNewChat(): void {
    if (busy) return;
    if (!confirm('开一个新对话？当前对话会存档，可在「历史」里随时恢复。')) return;
    const archived = archiveChat(work.id, { turns, proposal });
    setArchived(archived);
    const fresh = loadChat(work.id); // 空存储时返回默认欢迎会话
    saveChat(work.id, { turns: fresh.turns, proposal: null });
    setTurns(fresh.turns);
    setProposal(null);
    setError(null);
    setHistOpen(false);
  }

  /** 恢复存档会话：当前会话若有效先自动存档，再切换到所选存档 */
  function restoreFromArchive(index: number): void {
    const picked = takeArchived(work.id, index);
    if (!picked) return;
    archiveChat(work.id, { turns, proposal }); // 当前会话有效则顺手存档
    saveChat(work.id, picked);
    setTurns(picked.turns);
    setProposal(picked.proposal);
    setError(null);
    setHistOpen(false);
  }

  /** 确认策划案 → 一键应用（数据层编排见 book-outline-apply） */
  async function apply(p: PlannerProposal): Promise<void> {
    if (applying) return;
    const ok = confirm(
      `将写入《${work.title}》的「资料」：${(p.extracted.chapters ?? []).length} 章大纲、背景、核心矛盾、势力，并按角色/物品一键建卡绑定。\n` +
        '已有正文不受影响；本次应用前的资料自动存入历史，可随时回滚。继续？',
    );
    if (!ok) return;
    setApplying(true);
    setError(null);
    try {
      const { updated, msg } = await applyProposalToBook(work, p, setAiStage);
      onApplied(updated);
      setAppliedMsg(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : '应用失败，请重试');
    } finally {
      setAiStage(null);
      setApplying(false);
    }
  }

  /** 历史回滚：恢复该版本的资料切片（不动已绑定的卡/书） */
  async function rollback(v: AppliedVersion): Promise<void> {
    try {
      const updated = await restoreBookSlice(work, v);
      onApplied(updated);
      setAppliedMsg(`已回滚到 ${new Date(v.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 的版本`);
    } catch {
      setError('回滚失败（可能版本冲突），请重试');
    }
  }

  const stageText = applyStageText(aiStage);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="book-outline-chat">
      {/* 状态条：说明 + 新对话 + 历史入口 */}
      <div className="shrink-0 px-4 pt-3">
        <p className="flex items-center gap-1.5 text-[11px] text-[hsl(var(--fg-muted))]" data-testid="book-outline-hint">
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
          全书策划（每本书独立会话）——确认后一键写入「资料」
          <button
            type="button"
            onClick={startNewChat}
            data-testid="book-outline-new-chat"
            title="开一个新对话（当前对话存档，可随时恢复）"
            className="ml-auto flex shrink-0 items-center gap-1 text-[hsl(var(--accent))]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
            新对话
          </button>
          <button
            type="button"
            onClick={() => setHistOpen((v) => !v)}
            data-testid="book-outline-hist-btn"
            className="flex shrink-0 items-center gap-1 text-[hsl(var(--accent))]"
          >
            <History className="h-3.5 w-3.5" aria-hidden />
            历史{history.length > 0 ? `(${history.length})` : ''}
          </button>
        </p>
        {histOpen && <HistoryPanel archived={archived} history={history} onRestore={restoreFromArchive} onRollback={rollback} />}
      </div>

      {/* 聊天流 */}
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <ChatTranscript
          turns={turns}
          busy={busy}
          error={error}
          appliedMsg={appliedMsg}
          onSend={(txt) => void send(txt)}
          onGoWrite={onGoWrite}
        />

        {/* 策划案卡：确认后一键应用到「资料」 */}
        {proposal && !busy && <ProposalCard proposal={proposal} applying={applying} stageText={stageText} onApply={apply} />}
      </div>

      <ChatComposer input={input} busy={busy} onInput={setInput} onSend={send} />
    </div>
  );
}
