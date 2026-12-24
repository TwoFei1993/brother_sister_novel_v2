/**
 * 角色卡的三个 LLM 后台任务（从 ../CharacterCard.tsx 拆出）：档案重生成 / 资产卡补全 / 服装库设计，
 * 外加三个提交入口（fillAssetCard / generateOutfits / regenerateProfile）。
 *
 * 在 CharacterCard 的渲染上下文内调用，hook 仍归属 CharacterCard；调用顺序与数量同拆分前一致：
 * useBgLlmTask(档案) → useBgLlmTask(资产卡) → useState(outfitBusy) → useBgLlmTask(服装库) → 挂载 resume effect。
 */
import { useEffect, useState } from 'react';

import { useDuanjuStore } from '../../store';
import { useSettingsStore } from '../../../../stores/settings';
import { generateDuanjuImage, imageProviderForApi } from '../../../../api/duanju';
import { buildOutfitMessages } from '../../lib/prompts/prompts-outfit';
import { buildAssetCardMessages, rebuildCharacterProfileMessages } from '../../lib/characterExtract';
import { useBgLlmTask } from '../../../../hooks/useBgLlmTask';
import type { DuanjuCharacter, DuanjuProject } from '@shared/duanju';

import { buildAssetCardPatch } from './assetCardPatch';
import type { SaveCharacter } from './common';

interface Args {
  workId: string;
  character: DuanjuCharacter;
  project: DuanjuProject | null;
  save: SaveCharacter;
  /** 传 null 清除错误提示 */
  setError: (msg: string | null) => void;
}

export function useCharacterLlmTasks({ workId, character, project, save, setError }: Args) {
  /** 单角色档案重生成（用户需求 2026-11-11：重生成的是文字档案而非图片）——后台任务（切出安全） */
  const profileBg = useBgLlmTask(`char-profile-${workId}-${character.id}`, (text) => {
    void save({ profile: text.trim() });
  }, (msg) => setError(msg));

  /** AI 补全资产卡（2026-12-08）：只填缺失栏——identityMark/tabooNotes/expressionBank 已有值不覆盖 */
  const assetCardBg = useBgLlmTask(`char-assetcard-${workId}-${character.id}`, (raw) => {
    const next = buildAssetCardPatch(character, raw);
    if (!next) {
      setError('资产卡补全失败（模型未返回合法 JSON），请重试');
      return;
    }
    void save(next);
  }, (msg) => setError(msg));

  function fillAssetCard(): void {
    const busy = assetCardBg.state?.status === 'submitting' || assetCardBg.state?.status === 'running';
    if (busy) return;
    if (!character.name.trim() || !character.profile.trim()) {
      setError('先填角色名和外观锚点（提取的依据）');
      return;
    }
    setError(null);
    const prefs = useSettingsStore.getState().llmPrefs;
    assetCardBg.submit({
      source: prefs.source,
      model: prefs.model,
      messages: buildAssetCardMessages(project!.script?.text ?? '', character.name, character.profile),
      thinking: false,
      params: { max_tokens: 1200 },
      label: `资产卡·${character.name}`,
    });
  }

  /** 服装库 AI 生成（B5 闭环）：LLM 出 N 套白底商品图 prompt → 写 outfits → 逐套本地生图入 outfitImages */
  const [outfitBusy, setOutfitBusy] = useState(false);
  const outfitBg = useBgLlmTask(`char-outfit-${workId}-${character.id}`, async (raw) => {
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      setError('服装库生成失败（模型未返回清单），请重试');
      return;
    }
    await save({ outfits: lines, outfitImages: [] });
    setOutfitBusy(true);
    try {
      // 逐套生图（本地 H3-Image，每张 1.5–8 分钟；LLM 输出行即完整生图 prompt——白底陈列规范已在 system 内）
      for (const line of lines) {
        await generateDuanjuImage(workId, { kind: 'outfit', refId: character.id, prompt: line, provider: imageProviderForApi() });
      }
      await useDuanjuStore.getState().load(workId);
    } catch (err) {
      setError(err instanceof Error ? `服装图部分失败：${err.message}` : '服装图生成失败');
    } finally {
      setOutfitBusy(false);
    }
  }, (msg) => setError(msg));

  // 挂载即恢复三个后台任务（站内离开再回来显示「生成中」；与 CharactersPane/StoryboardPane 接线一致）
  const { resume: resumeProfile } = profileBg;
  const { resume: resumeAssetCard } = assetCardBg;
  const { resume: resumeOutfit } = outfitBg;
  useEffect(() => {
    resumeProfile();
    resumeAssetCard();
    resumeOutfit();
  }, [resumeProfile, resumeAssetCard, resumeOutfit]);

  function generateOutfits(): void {
    const busy = outfitBg.state?.status === 'submitting' || outfitBg.state?.status === 'running';
    if (busy || outfitBusy) return;
    if (!character.name.trim() || !character.profile.trim()) {
      setError('先填角色名和外观锚点（服装设计的依据）');
      return;
    }
    setError(null);
    const prefs = useSettingsStore.getState().llmPrefs;
    outfitBg.submit({
      source: prefs.source,
      model: prefs.model,
      messages: buildOutfitMessages(project!.style, character.name, character.profile, 6),
      thinking: false,
      params: { max_tokens: 2000 },
      label: `服装库·${character.name}`,
    });
  }

  function regenerateProfile(): void {
    const busy = profileBg.state?.status === 'submitting' || profileBg.state?.status === 'running';
    if (busy || !character.name.trim()) {
      if (!character.name.trim()) setError('先填角色名——重生成需要知道角色是谁');
      return;
    }
    setError(null);
    profileBg.submit({
      source: useSettingsStore.getState().llmPrefs.source,
      model: useSettingsStore.getState().llmPrefs.model,
      messages: rebuildCharacterProfileMessages(
        project!.script.text,
        character.name,
        character.profile,
        project!.reviewCards.characterRelations,
      ),
      thinking: false,
      params: { max_tokens: 2000 },
      label: `重生成档案·${character.name}`,
    });
  }

  return { profileBg, assetCardBg, outfitBg, outfitBusy, fillAssetCard, generateOutfits, regenerateProfile };
}
