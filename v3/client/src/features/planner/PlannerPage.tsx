/**
 * 聊天式创作向导（豆包式多会话）：左侧历史会话栏（可展开/收缩）+ 聊天流 + 策划案卡片
 *
 * 用户描述想法 → 向导 grill 式问清关键点 → 产出完整策划案 → 聊天迭代 → 一键开书。
 * 多会话：每个创作想法一个独立对话（localStorage 持久化，见 sessions.ts）；
 * 思考流打字机（💭+思考尾部滚动）；LLM 协议见 planner-llm.ts；导入复用 misc/wizard/importAllAssets。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { createWork } from '../../api/works';
import { createItem } from '../../api/library';
import { type WritingStyle } from '@shared/work';
import { useSettingsStore } from '../../stores/settings';
import { useBgLlmTask } from '../../hooks/useBgLlmTask';
import { workPath } from '../../lib/work-route';
import { importAllAssets, type ImportedAssets } from '../misc/wizard/importAll';
import { parsePlannerReply, plannerMessages, type PlannerProposal } from './planner-llm';
import { createSession, loadStore, persist, type PlannerSession, type PlannerTurn } from './sessions';
import PlannerHeader from './planner-page/PlannerHeader';
import PlannerSidebarRegion from './planner-page/PlannerSidebarRegion';
import PlannerTurns from './planner-page/PlannerTurns';
import PlannerProposalCard from './planner-page/PlannerProposalCard';
import PlannerComposer from './planner-page/PlannerComposer';
import { PENDING_KEY, readPending, clearPending, type PlannerPendingCtx } from './planner-page/pending';
import { buildPlannerWorkInput } from './planner-page/importWork';
import { ensureTitle } from './planner-page/sessionTitle';

const SIDEBAR_KEY = 'v3-planner-sidebar-open';

export default function PlannerPage() {
  const navigate = useNavigate();
  const store0 = useMemo(loadStore, []);
  const [sessions, setSessions] = useState<PlannerSession[]>(store0.sessions);
  const [activeId, setActiveId] = useState(store0.activeId);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      // 窄屏（APK/手机）默认收起会话栏，聊天流全宽
      return localStorage.getItem(SIDEBAR_KEY) !== '0' && window.innerWidth >= 768;
    } catch {
      return window.innerWidth >= 768;
    }
  });
  const [input, setInput] = useState('');
  const [importing, setImporting] = useState(false);
  // 写作风格（向导建书随 settings 下发；用户需求：向导内也可选文风）
  const [writingStyle, setWritingStyle] = useState<WritingStyle>('default');
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  /** 最新会话镜像（bg onDone 异步回调防闭包旧值；解析部分更新需读当轮基准策划案） */
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;

  const active = sessions.find((s) => s.id === activeId) ?? sessions[0];
  const turns = active?.turns ?? [];
  const proposal = active?.proposal ?? null;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, proposal]);

  /** 单一状态源：所有对话/策划案更新走 updateActive（顺带刷新 updatedAt 并落盘） */
  function updateActive(fn: (s: PlannerSession) => PlannerSession): void {
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === activeId ? { ...fn(s), updatedAt: Date.now() } : s));
      persist({ sessions: next, activeId });
      return next;
    });
  }

  /** 按会话 id 写回（bg 任务的 onDone 可能在用户切走会话后触发——不能用绑定当前 activeId 的 updateActive） */
  function updateSessionById(sessionId: string, fn: (s: PlannerSession) => PlannerSession): void {
    setSessions((prev) => {
      const next = prev.map((s) => (s.id === sessionId ? { ...fn(s), updatedAt: Date.now() } : s));
      persist({ sessions: next, activeId });
      return next;
    });
  }

  /**
   * 向导生成后台化（用户报告 2026-11-11：切出 App 必死「长时间无响应，已自动停止」——
   * 页面内流式 SSE 切后台必断 + 90s 看门狗中止；bg 任务 server 端执行，切出安全）。
   * 提交上下文持久化 localStorage（跨页面卸载/重挂恢复——ref 方案会丢结果，同场景重写教训）。
   */
  const plannerBg = useBgLlmTask(
    'planner-global',
    (text) => {
      const ctx = readPending();
      clearPending();
      if (!ctx) return;
      void (async () => {
        // 迭代轮「只输出变动部分」协议：带当前基准解析（占位回填 + 缺失字段继承基准）
        const baseline = sessionsRef.current.find((s) => s.id === ctx.sessionId)?.proposal ?? null;
        let parsed = parsePlannerReply(text, baseline);
        // 推理模型把预算吃在思考上（JSON 半截）→ 翻倍预算重提交一次（原 callPlanner 双段语义）
        if (!parsed && !ctx.retried) {
          ctx.retried = true;
          localStorage.setItem(PENDING_KEY, JSON.stringify(ctx));
          plannerBg.submit({
            source: useSettingsStore.getState().llmPrefs.source,
            model: useSettingsStore.getState().llmPrefs.model,
            messages: ctx.messages as never,
            thinking: useSettingsStore.getState().llmPrefs.thinking !== false,
            params: { max_tokens: 24000 },
            label: '向导生成（预算翻倍重试）',
          });
          return;
        }
        if (!parsed) {
          updateSessionById(ctx.sessionId, (s) => ({ ...s, turns: [...s.turns, { role: 'assistant' as const, text: '生成失败：模型两轮均未返回合法结构——请重试或换个说法' }] }));
          if (ctx.fromInput) setInput(ctx.draft);
          return;
        }
        // 解析时已带基准合并（parsePlannerReply 第二参），此处直接入会话
        updateSessionById(ctx.sessionId, (s) => ({
          ...s,
          turns: [...s.turns, { role: 'assistant' as const, text: parsed!.reply, questions: parsed!.questions }],
          ...(parsed!.proposal ? { proposal: parsed!.proposal } : {}),
        }));
      })();
    },
    (msg: string) => {
      const ctx = readPending();
      clearPending();
      setError(msg || '请求失败，请重试');
      if (ctx?.fromInput) setInput(ctx.draft);
    },
  );
  const bgBusy = plannerBg.state?.status === 'submitting' || plannerBg.state?.status === 'running';
  // 挂载即恢复进行中的向导任务（站内离开再回来显示「生成中」，与 CharactersPane/StoryboardPane 接线一致；
  // 漏接时用户以为没发出又点一次 → 重复提交与双倍计费）
  const { resume: resumePlanner } = plannerBg;
  useEffect(() => {
    resumePlanner();
  }, [resumePlanner]);

  function newSession(): void {
    const s = createSession();
    setSessions((prev) => {
      const next = [s, ...prev];
      persist({ sessions: next, activeId: s.id });
      return next;
    });
    setActiveId(s.id);
  }

  function removeSession(id: string): void {
    setSessions((prev) => {
      let next = prev.filter((s) => s.id !== id);
      if (next.length === 0) next = [createSession()];
      const aid = next.some((s) => s.id === activeId) ? activeId : next[0].id;
      persist({ sessions: next, activeId: aid });
      setActiveId(aid);
      return next;
    });
  }

  /** 发送（后台化）：切出 App 生成继续；questionRounds≥3 或用户点「直接生成」→ 附加收敛指令强制出案 */
  async function send(
    text: string,
    opts: { isReroll?: boolean; fromInput?: boolean; forceGenerate?: boolean } = {},
  ): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || bgBusy) return;
    setError(null);
    // 反馈⑤（review #5）：仅输入框发起的发送清空输入框——chip/问题提交/重roll 不经输入框，不动草稿
    if (opts.fromInput) setInput('');

    // 关键：本次消息必须进 LLM 历史（setSessions 是异步的，不能用旧值拼）
    const base = opts.isReroll ? turns.slice(0, -2) : turns;
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = base.map((t) => ({
      role: t.role,
      content: t.text,
    }));
    // 提问轮次硬限制（用户要求：最多 3 轮）：第 3 轮回答或用户点「直接生成」→ 附加收敛指令。
    // 仅限「尚无策划案」阶段——策划案生成后是自由调整模式（用户反馈：可反复用自己的话沟通调整），
    // 调整消息原样透传，不再附加「不要再提问」收敛指令污染迭代对话
    const questionRounds = turns.filter((t) => t.role === 'assistant' && (t.questions?.length ?? 0) > 0).length;
    const converge = !proposal && (opts.forceGenerate || questionRounds >= 3);
    const finalText = converge
      ? `${trimmed}\n（请直接基于以上全部信息生成完整策划案：questions 传空数组、outline 一次性填全，不要再提问）`
      : trimmed;
    history.push({ role: 'user', content: finalText });
    const userTurn: PlannerTurn = { role: 'user', text: trimmed };
    if (opts.isReroll) updateActive((s) => ensureTitle({ ...s, turns: [...s.turns.slice(0, -2), userTurn] }));
    else updateActive((s) => ensureTitle({ ...s, turns: [...s.turns, userTurn] }));

    const msgs = plannerMessages(history, proposal);
    const prefs = useSettingsStore.getState().llmPrefs;
    localStorage.setItem(
      PENDING_KEY,
      JSON.stringify({
        sessionId: activeId,
        messages: msgs,
        retried: false,
        draft: trimmed,
        fromInput: opts.fromInput ?? false,
      } satisfies PlannerPendingCtx),
    );
    plannerBg.submit({
      source: prefs.source,
      model: prefs.model,
      messages: msgs as never,
      thinking: prefs.thinking !== false,
      params: { max_tokens: 32000, temperature: opts.isReroll ? 0.9 : 0.8 },
      label: '向导生成',
    });
  }

  async function confirmImport(): Promise<void> {
    if (!proposal) return;
    setImporting(true);
    setError(null);
    try {
      const assets: ImportedAssets = await importAllAssets(proposal.extracted);
      // 特殊物品资料卡（用户需求：物品道具有质感/形状/颜色/功能/承载感情等结构化描述）：
      // 策划案 items 逐条建卡（服务端同名幂等），失败的物品跳过不阻塞开书
      const itemIds: string[] = [];
      for (const it of proposal.extracted.items ?? []) {
        try {
          const created = await createItem({ name: it.name, summary: it.summary, owner: it.owner });
          itemIds.push(created.id);
        } catch {
          /* 单卡失败跳过 */
        }
      }
      const work = await createWork(buildPlannerWorkInput(proposal, assets, itemIds, writingStyle));
      // 移动设备走手机外壳（与 App 的 MobileRedirect 守卫同判定）：手机用户从「我的」/手机书架
      // 进向导建书后不再脱离外壳（此前固定 /work/:id——没底栏、没键盘适配）
      navigate(workPath(work.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败，请重试');
      setImporting(false);
    }
  }

  return (
    <div className="flex h-[100dvh] flex-col bg-[hsl(var(--bg))] text-[hsl(var(--fg))]">
      <PlannerHeader
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onGoMobile={() => navigate('/m/create')}
        onGoHome={() => navigate('/')}
      />

      {/* 中段：侧栏 + 聊天列 */}
      <div className="relative flex min-h-0 flex-1">
        <PlannerSidebarRegion
          open={sidebarOpen}
          sessions={sessions}
          activeId={active.id}
          onSelect={(sid) => {
            setActiveId(sid);
            if (window.innerWidth < 768) setSidebarOpen(false);
          }}
          onCreate={newSession}
          onDelete={removeSession}
          onClose={() => setSidebarOpen(false)}
        />

        {/* 右列：聊天流 + 输入区 */}
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-y-auto px-3 pb-12 pt-4 md:px-4 md:py-6">
            <PlannerTurns
              turns={turns}
              bgBusy={bgBusy}
              elapsedSec={plannerBg.state?.elapsedSec}
              error={error}
              onSend={(text) => void send(text)}
              onGenerateDirect={() => void send("(跳过剩余提问，直接生成完整策划案)", { forceGenerate: true })}
            />

            {proposal && (
              <PlannerProposalCard
                proposal={proposal}
                turns={turns}
                bgBusy={bgBusy}
                importing={importing}
                writingStyle={writingStyle}
                onWritingStyleChange={setWritingStyle}
                onReroll={(text) => void send(text, { isReroll: true })}
                onImport={() => void confirmImport()}
              />
            )}
            <div ref={bottomRef} />
          </main>

          <PlannerComposer
            value={input}
            onChange={setInput}
            bgBusy={bgBusy}
            importing={importing}
            onSend={() => void send(input, { fromInput: true })}
          />
        </div>
      </div>
    </div>
  );
}
