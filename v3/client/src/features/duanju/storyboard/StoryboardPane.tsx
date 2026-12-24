/**
 * 分镜分区（共识 D7 / 资料第 5 课）：集选择 + AI 拆镜头 + 镜头卡列表 + 整集批量
 *
 * - 集下拉（project.episodes，剧本拆解产出，可手增）
 * - 「AI 拆镜头」：generateTextOnce → parseStoryboard（角色/场景名映射 id + gridPrompt 组装）
 * - 批量：BatchBar（预估确认 → ImageQueue 排队 → 逐镜头状态；D6 烧钱操作不自动跑）
 */
import { useEffect, useMemo, useState } from 'react';
import { Plus, WandSparkles } from 'lucide-react';

import { useDuanjuStore } from '../store';
import { useSettingsStore } from '../../../stores/settings';
import { useBgLlmTask } from '../../../hooks/useBgLlmTask';
import { buildStoryboardMessages, parseStoryboard } from '../lib/prompts/prompts-storyboard';
import { effectiveEpisodeScript } from '../lib/pipeline/source';
import { usePipelineStore } from '../lib/pipeline/stores';
import { storyboardHealth } from '../lib/stale';
import { checkEpisodeStoryboard } from '../lib/storyboard-check';
import { auditStoryboard } from '@shared/duanju/storyboard-audit';
import { AuditPanel } from './audit/AuditPanel';
import { insertDraft } from './audit/insert';
import BindingRepair from './audit/BindingRepair';
import ShotCard from './ShotCard';
import BatchBar from './BatchBar';
import VideoBatchBar from './VideoBatchBar';
import MechanismPicker from './MechanismPicker';
import VoiceFixEditor from './VoiceFixEditor';

/** 提交拆镜头时记录目标集（onDone/恢复路径定位 patch 目标；切出回来仍可定位） */
const splitEpKey = (workId: string): string => `v3-storyboard-split-ep-${workId}`;

export default function StoryboardPane({ workId }: { workId: string }) {
  const { project, patch } = useDuanjuStore();
  const [epIndex, setEpIndex] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [videoBatchOpen, setVideoBatchOpen] = useState(false);

  const episode = useMemo(
    () => project?.episodes.find((e) => e.index === epIndex) ?? null,
    [project, epIndex],
  );
  const shots = useMemo(
    () =>
      project
        ? [...project.shots].filter((s) => s.episodeId === episode?.id).sort((a, b) => a.index - b.index)
        : [],
    [project, episode],
  );
  const health = useMemo(
    () => (project && episode ? storyboardHealth(project, episode.id) : { stale: 0, withImage: 0, total: 0 }),
    [project, episode],
  );
  /** 分镜整集机检（纯规则零成本；不阻塞）：时长闭合 / 台词预算 / 裸情绪词 / 必崩运镜 / 景别阶梯 / 钩子密度 */
  const checkIssues = useMemo(() => checkEpisodeStoryboard(shots, undefined, project?.characters, project?.scenes), [shots, project?.characters, project?.scenes]);
  const errors = useMemo(() => project && episode
    ? auditStoryboard(project, episode.id).filter(i => i.severity === 'error') : [], [project, episode]);
  /** 本集的分集剧本（没有则为空：拆镜头回退「原文 + 梗概」） */
  const episodeScript = useMemo(
    () => (project && episode ? effectiveEpisodeScript(project, episode) : undefined),
    [project, episode],
  );
  /** 流水线运行中：手动拆镜头与它抢同一批集，禁用 */
  const pipelineRunning = usePipelineStore((s) => s.runs[workId]?.status === 'running');

  /** 拆镜头结果应用（onDone 与切出恢复共用）：解析 → 替换该集镜头清单。
   *  P1 修复：patch 失败（409/断网）时保留 raw 到恢复键——LLM 拆了几分钟的结果不再凭空丢失 */
  function applySplit(raw: string): void {
    const cur = useDuanjuStore.getState().project;
    const epId = localStorage.getItem(splitEpKey(workId));
    if (!cur || !epId) {
      localStorage.removeItem(splitEpKey(workId));
      return;
    }
    const list = parseStoryboard(raw, epId, cur);
    if (list.length === 0) {
      localStorage.removeItem(splitEpKey(workId));
      setError('拆镜头失败（模型未返回合法结果），请重试');
      return;
    }
    const others = cur.shots.filter((s) => s.episodeId !== epId);
    void patch(workId, { shots: [...others, ...list] }).then((ok) => {
      if (ok) {
        localStorage.removeItem(splitEpKey(workId));
      } else {
        // 失败：raw 留在恢复键里，下次 mount 的 bg.resume() 不会自动重放（无 pending taskId），
        // 显式暂存一份原文供 conflict 解决后手动恢复
        localStorage.setItem(`duanju-split-raw-${workId}`, raw);
        setError('拆镜头结果保存失败，已暂存。' + (useDuanjuStore.getState().saveError ?? '请刷新后重试。'));
      }
    });
  }

  // 拆镜头后台化（切出 App 继续生成）：slot 按作品隔离（同一作品一次拆一集，天然互斥）
  const bg = useBgLlmTask(
    `storyboard-split-${workId}`,
    applySplit,
    (msg) => setError(msg),
  );
  const splitting = bg.state?.status === 'submitting' || bg.state?.status === 'running';

  // 后台任务恢复（mount 一次）：切出期间完成的拆镜头自动回填
  useEffect(() => {
    bg.resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId]);

  if (!project) return null;

  async function addShot(position = shots.length): Promise<void> {
    if (!episode || splitting || pipelineRunning || useDuanjuStore.getState().saving) return;
    await patch(workId, { shots: insertDraft(project!.shots, episode.id, position) });
  }

  /** AI 拆镜头（替换本集镜头清单；二次确认防误清）→ server 后台任务（切出安全）
   *  读本集的分集剧本；还没有时回退「原文 + 梗概」（设计共识 2026-11-26 第 3.5 节） */
  async function splitShots(): Promise<void> {
    if (!episode || splitting || pipelineRunning) return;
    if (shots.length > 0 && !confirm(`本集已有 ${shots.length} 个镜头，重新拆解将替换，继续？`)) return;
    setError(null);
    const prefs = useSettingsStore.getState().llmPrefs;
    localStorage.setItem(splitEpKey(workId), episode.id);
    // T8 机制锚（本集选定 ≤2 条）：解析成 title+summary 注入拆镜头（id 来自 public/duanju-mechanisms.json）
    const mechIds = episode.mechanisms ?? [];
    const mechanisms = (
      await fetch('/duanju-mechanisms.json')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    )?.items?.filter((m: { id: string }) => mechIds.includes(m.id)) ?? [];
    await bg.submit({
      source: prefs.source,
      model: prefs.model,
      messages: buildStoryboardMessages(
        `${episode.title}：${episode.synopsis}`,
        episodeScript || project!.script.text,
        project!.characters,
        project!.scenes,
        project!.props,
        mechanisms,
      ),
      thinking: false,
      params: { max_tokens: 32000 },
      label: `拆镜头·第${episode.index}集`,
    });
  }

  return (
    <div className="mx-auto w-full max-w-4xl lg:max-w-6xl px-4 py-4" data-testid="duanju-storyboard">
      <BindingRepair project={project} workId={workId} disabled={splitting||pipelineRunning}/>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select
          value={epIndex}
          onChange={(e) => setEpIndex(Number(e.target.value))}
          aria-label="选择集"
          className="h-9 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm outline-none"
        >
          {project.episodes.map((ep) => (
            <option key={ep.id} value={ep.index}>
              第 {ep.index} 集《{ep.title}》
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void splitShots()}
          disabled={!episode || splitting || pipelineRunning}
          className="flex h-9 items-center gap-1 rounded-lg border border-[hsl(var(--accent))] px-3 text-xs text-[hsl(var(--accent))] disabled:opacity-40"
          data-testid="storyboard-split"
          title={pipelineRunning ? '自动流水线正在运行——停掉或等它跑完再手动拆' : episodeScript ? '按本集的分集剧本拆镜头' : '本集还没有分集剧本：将按「原文 + 梗概」拆'}
        >
          <WandSparkles className="h-3.5 w-3.5" aria-hidden />
          {splitting ? '拆解中…' : '✨ AI 拆镜头'}
        </button>
        <button
          type="button"
          onClick={() => void addShot()}
          disabled={!episode || splitting || pipelineRunning}
          className="flex h-9 items-center gap-1 rounded-lg border border-[hsl(var(--border-soft))] px-3 text-xs disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          手动加镜头
        </button>
        {shots.length > 0 && (
          <button
            type="button"
            disabled={!!errors.length}
            onClick={() => setBatchOpen(true)}
            className="flex h-9 items-center gap-1 rounded-lg bg-[hsl(var(--accent))] px-3 text-xs font-medium text-[hsl(var(--accent-fg))]"
            data-testid="storyboard-batch"
          >
            ⚡ 整集批量出图
          </button>
        )}
        {shots.length > 0 && (
          <button
            type="button"
            disabled={!!errors.length}
            onClick={() => setVideoBatchOpen(true)}
            className="flex h-9 items-center gap-1 rounded-lg border border-[hsl(var(--accent))]/60 bg-[hsl(var(--accent))]/10 px-3 text-xs font-medium text-[hsl(var(--accent))]"
            data-testid="storyboard-video-batch"
            title="只补缺失镜头：串行视频+超分+归档全链，断点续跑，切出安全"
          >
            🎬 整集出片
          </button>
        )}
        <span className="text-xs text-[hsl(var(--fg-muted))]">
          {health.total} 镜 · {health.withImage} 已出图
          {health.stale > 0 && (
            <span className="ml-1 text-[hsl(var(--danger))]" data-testid="stale-count">
              · {health.stale} 待刷新（上游已改）
            </span>
          )}
        </span>
        <input
          defaultValue={project.visualSignature ?? ''}
          onBlur={(e) => {
            if (e.target.value !== (project.visualSignature ?? '')) {
              void useDuanjuStore.getState().patch(workId, { visualSignature: e.target.value.trim() || undefined });
            }
          }}
          placeholder="视觉签名（可选）：一组固定视觉词，逐字注入每帧/每镜 prompt——如「35mm颗粒、低对比暗部不死白、暖色逆光」"
          title="项目风格签名固定串：所有生帧/生视频 prompt 尾部逐字复用，跨镜风格一致的锚"
          className="h-9 min-w-[16rem] flex-1 rounded-lg border border-dashed border-[hsl(var(--border-soft))] bg-transparent px-3 text-xs text-[hsl(var(--fg-muted))] outline-none focus:border-[hsl(var(--accent))]"
          aria-label="项目视觉签名"
        />
      </div>

      <div className="mb-3">
        <VoiceFixEditor
          key={workId}
          value={project.voiceFixes ?? []}
          onSave={(next) => void useDuanjuStore.getState().patch(workId, { voiceFixes: next })}
        />
      </div>

      {/* T8 叙事机制锚（#6）：本集 ≤2 条机制注入拆镜头（284 选，public/duanju-mechanisms.json） */}
      {episode && (
        <div className="mb-3 max-w-2xl">
          <MechanismPicker
            episode={episode}
            onPick={(ids) => {
              const episodes = (useDuanjuStore.getState().project?.episodes ?? []).map((ep) =>
                ep.id === episode.id ? { ...ep, mechanisms: ids.length > 0 ? ids : undefined, } : ep,
              );
              void useDuanjuStore.getState().patch(workId, { episodes });
            }}
          />
        </div>
      )}

      {error && (
        <p className="mb-3 text-xs text-[hsl(var(--danger))]" role="alert">
          {error}
        </p>
      )}

      {!!shots.length && <AuditPanel issues={errors} script={episodeScript} shots={shots}
        disabled={splitting || pipelineRunning} insert={addShot} />}
      {checkIssues.length > 0 && (
        <details className="mb-3 max-w-3xl rounded-lg border border-[hsl(var(--border-soft))] px-3 py-2 text-xs" data-testid="storyboard-check">
          <summary className="cursor-pointer text-[hsl(var(--fg-muted))]">
            ⚠ 分镜机检 {checkIssues.length} 条提示（另见分镜结构验收）
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[hsl(var(--fg-muted))]">
            {checkIssues.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </details>
      )}

      {splitting && (
        <p className="mb-3 text-xs text-[hsl(var(--fg-muted))]" data-testid="split-bg-tip">
          ⏳ 拆解中（后台执行）——切出去干别的，回来自动回填镜头清单…
        </p>
      )}

      {shots.length === 0 && (
        <p className="py-12 text-center text-sm text-[hsl(var(--fg-muted))]">
          本集还没有镜头——「AI 拆镜头」按本集剧本自动拆，或手动加
          {!episodeScript && <span className="block text-xs">（本集还没有分集剧本，将按「原文 + 梗概」拆；想拆得更准，先到「剧本」tab 改编这一集）</span>}
        </p>
      )}

      <div className="flex flex-col gap-4">
        {shots.map((shot) => (
          <div key={shot.id} id={'storyboard-'+shot.id}><ShotCard workId={workId} shot={shot} /></div>
        ))}
      </div>

      {batchOpen && !errors.length && episode && (
        <BatchBar
          workId={workId}
          episodeTitle={`第 ${episode.index} 集《${episode.title}》`}
          shots={shots}
          onClose={() => setBatchOpen(false)}
        />
      )}
      {videoBatchOpen && !errors.length && episode && (
        <VideoBatchBar
          workId={workId}
          episodeTitle={`第 ${episode.index} 集《${episode.title}》`}
          shots={shots}
          onClose={() => setVideoBatchOpen(false)}
        />
      )}
    </div>
  );
}
