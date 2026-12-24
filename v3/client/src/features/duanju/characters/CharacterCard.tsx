/**
 * 角色卡（共识 D6 / 资料第 3 课）：档案编辑 + 设定图生成/重roll + 主参考图选定
 *
 * - 档案（名字/外观锚点）blur 保存并 bump updatedAt（stale 联动事实源）
 * - 「生成设定图」：MiniMax image-01（正面全身·无动作；server 持参考图逻辑）
 * - 主参考图：生四宫格时保持人物一致（Data URL，spike S8）；首图自动设为主参考
 * - 三个 LLM 后台任务在同目录 character-card/useCharacterLlmTasks（在本组件渲染上下文内调用，hook 仍归属本组件）；
 *   各区块的视图为 character-card/ 下的纯展示组件
 */
import { useEffect, useRef, useState } from 'react';
import { ImageIcon, Trash2 } from 'lucide-react';

import { useDuanjuStore } from '../store';
import CharacterStates from './CharacterStates';
import { generateDuanjuImage, uploadDuanjuImageFile, imageProviderForApi } from '../../../api/duanju';
import { anchorPortraitPrompt, characterQuadSheetPrompt } from '../lib/prompts/prompts-image';
import type { DuanjuCharacter } from '@shared/duanju';

import { AssetCardSection } from './character-card/AssetCardSection';
import { OutfitLibrarySection } from './character-card/OutfitLibrarySection';
import { ProfileActions } from './character-card/ProfileActions';
import { ProfileFields } from './character-card/ProfileFields';
import { SheetImageGrid, SheetUpload } from './character-card/SheetImages';
import { useCharacterLlmTasks } from './character-card/useCharacterLlmTasks';

interface Props {
  workId: string;
  character: DuanjuCharacter;
}

/** 角色名停止输入后延迟提交（失焦则立即）；期间不发 PATCH */
const NAME_COMMIT_DELAY_MS = 600;

export default function CharacterCard({ workId, character }: Props) {
  const { project, patch, saving } = useDuanjuStore();
  const [generating, setGenerating] = useState(false);
  const sheetFileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  /** 角色名编辑态（null=跟随 store）与停止输入提交的定时器（见下方 commitName） */
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const nameTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (nameTimerRef.current !== null) window.clearTimeout(nameTimerRef.current);
    },
    [],
  );

  // 档案重生成 / 资产卡补全 / 服装库设计三个后台任务（含挂载即 resume）
  const { profileBg, assetCardBg, outfitBg, outfitBusy, fillAssetCard, generateOutfits, regenerateProfile } = useCharacterLlmTasks({
    workId,
    character,
    project,
    save,
    setError,
  });

  if (!project) return null;

  /** 字段提交：fields 用函数式——排队轮到时基于最新 project 计算（前一次提交的改动不会被本次快照覆盖） */
  async function save(next: Partial<DuanjuCharacter>): Promise<void> {
    await patch(workId, (cur) => ({
      characters: cur.characters.map((c) => (c.id === character.id ? { ...c, ...next, updatedAt: Date.now() } : c)),
    }));
  }

  /**
   * 角色名本地编辑态（null=跟随 store）。此前受控输入每敲一键直接 PATCH：弱网下连续击键的多个请求
   * 同一 revision、后发的 409，且受控值在响应前被重置导致丢字。现在停止输入 600ms 或失焦才提交一次；
   * 提交即结束编辑态——PATCH 失败时 store 未变，输入框自然显示回滚后的旧名。
   */
  function commitName(value: string): void {
    if (nameTimerRef.current !== null) {
      window.clearTimeout(nameTimerRef.current);
      nameTimerRef.current = null;
    }
    setNameDraft(null);
    if (value !== character.name) void save({ name: value });
  }

  async function generateSheet(): Promise<void> {
    if (generating || !character.name.trim() || !character.profile.trim()) {
      if (!character.name.trim() || !character.profile.trim()) setError('先填角色名和外观锚点（生图一致性的事实源）');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const prompt = characterQuadSheetPrompt(project!.style, character.name, character.profile);
      await generateDuanjuImage(workId, {
        kind: 'character',
        refId: character.id,
        prompt,
        aspectRatio: '1:1',
        provider: imageProviderForApi(),
        sheetSplit: { style: project!.style, name: character.name, profile: character.profile },
      });
      // server 已把 project 随响应更新——拉最新
      await useDuanjuStore.getState().load(workId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成失败，请重试');
    } finally {
      setGenerating(false);
    }
  }

  /** 大头照锚点（B4）：正脸特写单视图——分帧参考通道 image1 用它脸最稳（三视图整图会摊小脸/拉远景） */
  async function generateAnchor(): Promise<void> {
    if (generating || !character.name.trim() || !character.profile.trim()) {
      if (!character.name.trim() || !character.profile.trim()) setError('先填角色名和外观锚点');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const prompt = anchorPortraitPrompt(project!.style, character.name, character.profile);
      await generateDuanjuImage(workId, {
        kind: 'character',
        refId: character.id,
        prompt,
        aspectRatio: '4:5',
        provider: imageProviderForApi(),
      });
      await useDuanjuStore.getState().load(workId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成失败，请重试');
    } finally {
      setGenerating(false);
    }
  }

  /** 外部生图回流（豆包/即梦免费生成后上传，记入设定图候选） */
  async function onSheetPicked(e: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setGenerating(true);
    setError(null);
    try {
      await uploadDuanjuImageFile(workId, 'character', character.id, file);
      await useDuanjuStore.getState().load(workId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请重试');
    } finally {
      setGenerating(false);
    }
  }

  /** 删除角色：fields 用函数式——排队轮到时基于最新 project 过滤，不把排队期间别的角色改动覆盖回去（同 save） */
  async function removeCharacter(): Promise<void> {
    if (!confirm(`删除角色「${character.name || '未命名'}」及其设定图记录？`)) return;
    await patch(workId, (cur) => ({ characters: cur.characters.filter((c) => c.id !== character.id) }));
  }

  return (
    <div className="rounded-xl border border-[hsl(var(--border-soft))] p-4" data-testid="duanju-character-card">
      <div className="flex items-center gap-2">
        <input
          value={nameDraft ?? character.name}
          onChange={(e) => {
            setNameDraft(e.target.value);
            if (nameTimerRef.current !== null) window.clearTimeout(nameTimerRef.current);
            nameTimerRef.current = window.setTimeout(() => commitName(e.target.value), NAME_COMMIT_DELAY_MS);
          }}
          onBlur={(e) => commitName(e.target.value)}
          placeholder="角色名（必填）"
          className="h-10 flex-1 rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 text-sm font-medium outline-none focus:border-[hsl(var(--accent))]"
          aria-label="角色名"
        />
        <button
          type="button"
          onClick={() => void generateSheet()}
          disabled={generating || saving}
          className="flex h-10 shrink-0 items-center gap-1 rounded-lg bg-[hsl(var(--accent))] px-3 text-xs font-medium text-[hsl(var(--accent-fg))] disabled:opacity-40"
          data-testid="char-gen-sheet"
        >
          <ImageIcon className="h-3.5 w-3.5" aria-hidden />
          {generating ? '生成中…' : character.sheetImages.length ? '再生成一张' : '✨ 生成设定图'}
        </button>
        <button
          type="button"
          onClick={() => void removeCharacter()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[hsl(var(--fg-muted))] hover:text-[hsl(var(--danger))]"
          aria-label="删除角色"
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <ProfileFields character={character} save={save} />

      <CharacterStates workId={workId} character={character} />

      <AssetCardSection character={character} save={save} onFill={fillAssetCard} state={assetCardBg.state} />

      <OutfitLibrarySection
        workId={workId}
        character={character}
        save={save}
        onGenerate={generateOutfits}
        outfitBusy={outfitBusy}
        state={outfitBg.state}
      />

      {error && (
        <p className="mt-2 text-xs text-[hsl(var(--danger))]" role="alert">
          {error}
        </p>
      )}

      <ProfileActions
        onRegenerate={regenerateProfile}
        state={profileBg.state}
        onGenerateAnchor={generateAnchor}
        generating={generating}
        saving={saving}
      />

      <SheetUpload fileRef={sheetFileRef} generating={generating} onPicked={onSheetPicked} />
      {character.sheetImages.length > 0 && <SheetImageGrid workId={workId} character={character} save={save} />}
    </div>
  );
}
