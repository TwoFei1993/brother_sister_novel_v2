/**
 * 策划案「一键开书」的建书入参组装：把策划案 + 已导入资产 + 已建物品卡 id + 向导内选的文风
 * 整理成 createWork 的参数。纯函数、同步无副作用（网络调用仍由调用方发起）。
 * 从 ../PlannerPage.tsx 拆出（原文件超 300 行）。
 */
import type { CreateWorkInput } from '../../../api/works';
import { defaultNovelSettings, type WritingStyle } from '@shared/work';
import type { ImportedAssets } from '../../misc/wizard/importAll';
import { proposalToChapterSettings, type PlannerProposal } from '../planner-llm';

export function buildPlannerWorkInput(
  proposal: PlannerProposal,
  assets: ImportedAssets,
  itemIds: string[],
  writingStyle: WritingStyle,
): CreateWorkInput {
  const { chapterOutlines, volumeOutlines, desiredChapterCount } = proposalToChapterSettings(proposal);
  return {
    title: proposal.title,
    mode: 'novel',
    genre: proposal.genre,
    characterIds: assets.characterIds,
    worldbookIds: assets.worldbookIds,
    ...(itemIds.length > 0 ? { itemIds } : {}),
    settings: {
      ...defaultNovelSettings,
      writingStyle,
      chapterOutlines,
      volumeOutlines,
      desiredChapterCount,
      backgroundNote: proposal.extracted.background,
      coreConflict: proposal.extracted.conflict,
      factions: proposal.extracted.factions.join('、'),
    },
  };
}
