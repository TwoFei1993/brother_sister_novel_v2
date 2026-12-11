/**
 * 角色分区（共识 D6 / 资料第 3 课）：档案列表 + AI 提取 + 设定图生成
 *
 * - 「＋ 新增角色」：空白档案卡
 * - 「✨ 从人物关系提取」：审核卡 characterRelations + 剧本 → 角色档案 JSON（generateTextOnce）
 * - 每卡见 CharacterCard：档案编辑 / 设定图生成 / 主参考图选定
 */
import { useEffect, useState } from 'react';
import { Plus, WandSparkles } from 'lucide-react';

import { useDuanjuStore } from '../store';
import { useBgLlmTask } from '../../../hooks/useBgLlmTask';
import { generateTextOnce } from '../../../api/llm';
import { imageProviderForApi } from '../../../api/duanju';
import { useSettingsStore } from '../../../stores/settings';
import CharacterCard from './CharacterCard';
import { ImageQueue } from '../lib/imageQueue';
import { characterQuadSheetPrompt } from '../lib/prompts/prompts-image';
import { ImagePlus } from 'lucide-react';
import { buildCharacterExtractMessages, parseCharacterExtract } from '../lib/characterExtract';
import { validateCharacterDistinctness } from '../lib/prompts/prompts-dimensions';
import type { DuanjuCharacter } from '@shared/duanju';

function newCharacter(): DuanjuCharacter {
  return {
    id: `char-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: '',
    profile: '',
    sheetImages: [],
    refImageId: null,
    updatedAt: Date.now(),
  };
}

export default function CharactersPane({ workId }: { workId: string }) {
  const { project, patch } = useDuanjuStore();
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [distinctIssues, setDistinctIssues] = useState<string[] | null>(null);
  /** 一键全部出图（反馈 #8）：并发 2 队列，进行中切 tab 不中断（pane 常驻挂载） */
  const [queue] = useState(() => new ImageQueue());
  const [batching, setBatching] = useState(0); // 剩余任务数（0=空闲）

  // 角色提取后台化（切出 App 继续生成，回来轮询取结果自动合并）
  const bg = useBgLlmTask(
    `characters-extract-${workId}`,
    (raw: string) => {
      const cur = useDuanjuStore.getState().project;
      if (!cur) return;
      const list = parseCharacterExtract(raw);
      if (!list || list.length === 0) {
        setError('角色提取失败（模型未返回合法结果），请重试');
        return;
      }
      void (async () => {
        const merged = [...cur.characters];
        for (const c of list) {
          if (!merged.some((x) => x.name === c.name)) {
            merged.push({
              id: `char-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: c.name,
              profile: c.profile,
              lockPhrase: c.lockPhrase,
              sheetImages: [],
              refImageId: null,
              updatedAt: Date.now(),
            });
          }
        }
        await useDuanjuStore.getState().patch(workId, { characters: merged });
      })();
    },
    (msg: string) => setError(msg),
  );

  // 后台任务恢复（mount 一次）：切出期间完成的提取自动回填
  useEffect(() => {
    bg.resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId]);

  if (!project) return null;

  async function addCharacter(): Promise<void> {
    await patch(workId, { characters: [...project!.characters, newCharacter()] });
  }

  /** AI 从剧本+人物关系提取角色档案（资料第 3 课：先有档案再有图）——后台任务（切出安全） */
  function extractCharacters(): void {
    if (extracting || bg.state?.status === 'submitting' || bg.state?.status === 'running') return;
    setError(null);
    bg.submit({
      source: useSettingsStore.getState().llmPrefs.source,
      model: useSettingsStore.getState().llmPrefs.model,
      messages: buildCharacterExtractMessages(
        project!.script.text,
        project!.reviewCards.characterRelations,
        project!.protagonists,
      ),
      thinking: false,
      label: '角色提取',
    });
  }

  return (
    <div className="mx-auto w-full max-w-3xl lg:max-w-5xl px-4 py-4" data-testid="duanju-characters">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void addCharacter()}
          className="flex h-9 items-center gap-1 rounded-lg border border-[hsl(var(--border-soft))] px-3 text-xs"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          新增角色
        </button>
        {project.script.text && (
          <button
            type="button"
            onClick={() => extractCharacters()}
            disabled={extracting || bg.state?.status === 'submitting' || bg.state?.status === 'running'}
            className="flex h-9 items-center gap-1 rounded-lg border border-[hsl(var(--accent))] px-3 text-xs text-[hsl(var(--accent))] disabled:opacity-40"
            data-testid="characters-extract"
          >
            <WandSparkles className="h-3.5 w-3.5" aria-hidden />
            {extracting || bg.state?.status === 'submitting' || bg.state?.status === 'running'
              ? `后台提取中…（${bg.state?.elapsedSec ?? 0}s，可切出）`
              : '✨ 从剧本提取角色'}
          </button>
        )}
        <span className="text-xs text-[hsl(var(--fg-muted))]">
          {project.characters.length} 个角色 · 主参考图用于分镜人物一致性
        </span>
        {/* 区分度自检（2026-12-08 调研）：防全员网红模板脸——底层参数必须拉开观众才分得清 */}
        <button
          type="button"
          onClick={() => setDistinctIssues(validateCharacterDistinctness(project.characters))}
          className="h-9 rounded-lg border border-[hsl(var(--border-soft))] px-3 text-xs"
          data-testid="characters-distinct-check"
          title="检查各角色档案是否拉开脸型/眼神/气场等底层参数"
        >
          区分度自检
        </button>
        {/* 画风（反馈 #8：设定图界面可改，改后全项目生效） */}
        <label className="flex items-center gap-1.5 text-xs text-[hsl(var(--fg-muted))]">
          画风
          <select
            value={project.style}
            onChange={(e) => void patch(workId, { style: e.target.value })}
            className="h-9 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-2 text-xs outline-none"
            data-testid="style-select"
          >
            {['动漫风', '3D 卡通', '写实', '国漫', '水墨'].map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        </label>
        {/* 一键全部角色出图（反馈 #8） */}
        {project.characters.some((c) => c.name.trim() && c.profile.trim()) && (
          <button
            type="button"
            onClick={() => {
              const targets = project!.characters.filter((c) => c.name.trim() && c.profile.trim());
              queue.setOnProject(() => useDuanjuStore.getState().load(workId));
              setBatching(targets.length);
              queue.enqueue(
                workId,
                targets.map((c) => ({
                  input: {
                    kind: 'character' as const,
                    refId: c.id,
                    prompt: characterQuadSheetPrompt(project!.style, c.name, c.profile),
                    aspectRatio: '1:1' as const,
                    provider: imageProviderForApi(),
                    // 批量入口同样走裁格+设主参考全流程（此前裸生成不裁格、不设主参考）
                    sheetSplit: { style: project!.style, name: c.name, profile: c.profile },
                  },
                  label: c.name,
                })),
              );
            }}
            disabled={batching > 0}
            className="flex h-9 items-center gap-1 rounded-lg bg-[hsl(var(--accent))] px-3 text-xs font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
            data-testid="characters-batch-gen"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden />
            {batching > 0 ? `批量生成中 剩${batching}…` : '⚡ 一键全部出设定图'}
          </button>
        )}
      </div>

      {batching > 0 && <QueueProgress queue={queue} onIdle={() => setBatching(0)} />}

      {error && (
        <p className="mb-3 text-xs text-[hsl(var(--danger))]" role="alert">
          {error}
        </p>
      )}

      {distinctIssues !== null && (
        <div className="mb-3 rounded-lg border border-[hsl(var(--border-soft))] p-3 text-xs" data-testid="characters-distinct-issues">
          {distinctIssues.length === 0 ? (
            <p className="text-[hsl(var(--fg-muted))]">✓ 区分度通过——各角色底层参数已拉开</p>
          ) : (
            <ul className="space-y-1 text-[hsl(var(--fg-muted))]">
              {distinctIssues.map((i) => (
                <li key={i}>⚠ {i}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {project.characters.length === 0 && (
        <p className="py-12 text-center text-sm text-[hsl(var(--fg-muted))]">
          还没有角色——手动新增，或点「从剧本提取角色」
        </p>
      )}

      <div className="flex flex-col gap-4">
        {project.characters.map((c) => (
          <CharacterCard key={c.id} workId={workId} character={c} />
        ))}
      </div>
    </div>
  );
}

/** 队列进度条（一键全部出图时显示；idle 时回调清零） */
function QueueProgress({ queue, onIdle }: { queue: ImageQueue; onIdle: () => void }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const un = queue.subscribe(() => setTick((t) => t + 1));
    return () => {
      un();
    };
  }, [queue]);
  const states = queue.snapshot();
  const done = [...states.values()].filter((x) => x.status === 'done').length;
  const fail = [...states.values()].filter((x) => x.status === 'fail').length;
  const total = states.size;
  useEffect(() => {
    if (total > 0 && done + fail >= total) onIdle();
  }, [total, done, fail, onIdle]);
  if (total === 0) return null;
  return (
    <p className="mb-3 text-xs text-[hsl(var(--fg-muted))]" data-testid="char-batch-progress">
      批量出图：{done}/{total} 成功{fail > 0 ? ` · 失败 ${fail}` : ''}
    </p>
  );
}
