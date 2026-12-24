/**
 * 组装资产加载（自 client/src/hooks/generation-pipeline.ts 拆出）：
 * - effectiveAssetIds：章号感知的绑定生效集（P2.2 绑定三态，共识 D4）
 * - buildItemBook：物品道具伪世界书（D4「整块注入」，同势力语义）
 * - loadRegexScripts / loadAssembleAssets：并行拉取作品绑定的资产（单项失败跳过不阻塞）
 */
import type { TavernCardV2, TavernPreset, TavernRegexScript } from '@shared/tavern';
import type { CharacterAsset } from '@shared/card';
import type { PresetAsset } from '@shared/preset';
import type { FactionAsset } from '@shared/assets/faction';
import type { ItemAsset } from '@shared/assets/item';
import { describeItem } from '@shared/assets/item';
import type { WorldbookAsset } from '@shared/worldbook';
import type { Work } from '@shared/work';

import { apiFetch } from '../../api/client';
import type { RegexAsset } from '../../api/library';

export interface AssembleAssets {
  preset: TavernPreset | null;
  cards: TavernCardV2[];
  /** 人物小传（作者手写角色生平；与 cards 同序对齐，空串=无小传） */
  bios: string[];
  worldbooks: WorldbookAsset[];
  /** 势力介绍（P2.2；整块注入提示词资料区，无逐条激活语义） */
  factions: FactionAsset[];
  regexScripts: TavernRegexScript[];
}

/** 拉取作品绑定的正则脚本（生成轨装配 + 显示轨渲染共用；单项失败跳过不阻塞） */
export async function loadRegexScripts(work: Work): Promise<TavernRegexScript[]> {
  const list = await Promise.all(
    work.regexScriptIds.map((id) =>
      apiFetch<RegexAsset>(`/api/regex-scripts/${id}`).then((a) => a.raw).catch(() => null),
    ),
  );
  return list.filter((s): s is TavernRegexScript => s !== null);
}

/**
 * 章号感知的绑定生效集（P2.2 绑定三态，共识 D4）
 *
 * 写第 C 章时素材生效 = 初始绑定 ids ∪ bindings(active 且 fromChapter≤C)。
 * chapterIndex 缺省（chat 模式/全量场景）= 不做章过滤，全部生效。
 */
export function effectiveAssetIds(
  work: Work,
  kind: 'character' | 'worldbook' | 'faction' | 'item',
  chapterIndex?: number,
): string[] {
  const initial =
    kind === 'character'
      ? work.characterIds
      : kind === 'worldbook'
        ? work.worldbookIds
        : kind === 'faction'
          ? (work.factionIds ?? [])
          : (work.itemIds ?? []);
  if (chapterIndex === undefined) return initial;
  const extra = (work.bindings ?? [])
    .filter((b) => b.kind === kind && b.status === 'active' && b.fromChapter <= chapterIndex)
    .map((b) => b.assetId);
  return [...new Set([...initial, ...extra])];
}

/**
 * 物品道具伪世界书（D4「整块注入」，同势力语义）：constant 条目复用世界书引擎注入路径。
 * 描述经 describeItem 只拼非空段（质感/形状/颜色/功能/承载感情/备注）。
 */
export function buildItemBook(items: ItemAsset[]): WorldbookAsset | null {
  if (items.length === 0) return null;
  return {
    id: '__items__',
    name: '物品道具（绑定生效）',
    raw: {
      entries: Object.fromEntries(
        items.map((it, i) => [
          String(i),
          {
            uid: i,
            key: [it.name],
            content: `【物品道具：${it.name}】${describeItem(it)}`,
            constant: true,
            enabled: true,
            insertion_order: 39,
          },
        ]),
      ),
    },
  };
}

/** 并行拉取作品绑定的资产；chapterIndex 给定时按绑定生效章过滤（novel 生成），缺省全量（chat） */
export async function loadAssembleAssets(work: Work, chapterIndex?: number): Promise<AssembleAssets> {
  const characterIds = effectiveAssetIds(work, 'character', chapterIndex);
  const worldbookIds = effectiveAssetIds(work, 'worldbook', chapterIndex);
  const factionIds = effectiveAssetIds(work, 'faction', chapterIndex);
  const itemIds = effectiveAssetIds(work, 'item', chapterIndex);
  const [preset, cardAssets, books, factions, itemAssets, regexScripts] = await Promise.all([
    work.presetId
      ? apiFetch<PresetAsset>(`/api/presets/${work.presetId}`).then((a) => a.raw).catch(() => null)
      : Promise.resolve(null),
    Promise.all(
      characterIds.map((id) =>
        apiFetch<CharacterAsset>(`/api/characters/${id}`).catch(() => null),
      ),
    ),
    Promise.all(worldbookIds.map((id) => apiFetch<WorldbookAsset>(`/api/worldbooks/${id}`).catch(() => null))),
    Promise.all(factionIds.map((id) => apiFetch<FactionAsset>(`/api/factions/${id}`).catch(() => null))),
    Promise.all(itemIds.map((id) => apiFetch<ItemAsset>(`/api/items/${id}`).catch(() => null))),
    loadRegexScripts(work),
  ]);
  // 壳层人物小传随卡同序保留（拉取失败的卡小传一并丢弃，序号对齐由 filter 同步完成）
  const keptCards = cardAssets.filter((a): a is CharacterAsset => a !== null);
  const cards = keptCards.map((a) => a.card);
  const bios = keptCards.map((a) => a.bio ?? '');
  const factionList = factions.filter((f): f is FactionAsset => f !== null);
  const itemList = itemAssets.filter((x): x is ItemAsset => x !== null);
  // 势力注入（D4「整块注入」）：构造成伪世界书 constant 条目，复用世界书引擎的既有注入路径（不动引擎）
  const factionBook: WorldbookAsset | null =
    factionList.length > 0
      ? {
          id: '__factions__',
          name: '势力设定（绑定生效）',
          raw: {
            entries: Object.fromEntries(
              factionList.map((f, i) => [
                String(i),
                {
                  uid: i,
                  key: [f.name],
                  content: `【势力设定：${f.name}】${f.description}${f.relations ? `\n与其他势力的关系：${f.relations}` : ''}${f.members?.length ? `\n主要成员：${f.members.join('、')}` : ''}`,
                  constant: true,
                  enabled: true,
                  insertion_order: 40,
                },
              ]),
            ),
          },
        }
      : null;
  const itemBook = buildItemBook(itemList);
  return {
    preset,
    cards,
    bios,
    worldbooks: [
      ...books.filter((b): b is WorldbookAsset => b !== null),
      ...(factionBook ? [factionBook] : []),
      ...(itemBook ? [itemBook] : []),
    ],
    factions: factionList,
    regexScripts,
  };
}
