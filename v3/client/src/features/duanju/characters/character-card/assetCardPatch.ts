/**
 * 资产卡 AI 补全的结果整理（从 ../CharacterCard.tsx 拆出）：解析模型输出 → 只填缺失栏的字段 patch；解析失败返回 null
 */
import { parseAssetCardOutput } from '../../lib/characterExtract';
import type { DuanjuCharacter } from '@shared/duanju';

/**
 * 只填缺失栏——identityMark/tabooNotes/expressionBank 已有值不覆盖；并追加一条版本记录。
 * 返回 null = 模型未返回合法 JSON（调用方据此提示重试）。
 */
export function buildAssetCardPatch(character: DuanjuCharacter, raw: string): Partial<DuanjuCharacter> | null {
  const fields = parseAssetCardOutput(raw);
  if (!fields) return null;
  return {
    ...(character.identityMark?.trim() ? {} : fields.identityMark ? { identityMark: fields.identityMark } : {}),
    ...(character.tabooNotes?.trim() ? {} : fields.tabooNotes ? { tabooNotes: fields.tabooNotes } : {}),
    ...((character.expressionBank?.length ?? 0) > 0 || !fields.expressionBank ? {} : { expressionBank: fields.expressionBank }),
    versionLog: [
      ...(character.versionLog ?? []),
      { at: Date.now(), note: `AI 补全资产卡（${[fields.identityMark && '识别点', fields.tabooNotes && '禁忌', fields.expressionBank?.length && '表情清单'].filter(Boolean).join('/') || '无新增'}）` },
    ],
  };
}
