/**
 * 角色卡各展示区块的共用件（从 ../CharacterCard.tsx 拆出）：字段保存函数类型 + 档案类输入框样式常量
 */
import type { DuanjuCharacter } from '@shared/duanju';

/** CharacterCard 的 save：函数式 patch，只改本角色并 bump updatedAt（排队轮到时基于最新 project 计算） */
export type SaveCharacter = (next: Partial<DuanjuCharacter>) => Promise<void>;

/** 档案类输入框共用样式（原为 CharacterCard 渲染期的局部常量，值不变） */
export const inputCls =
  'w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2 text-sm outline-none focus:border-[hsl(var(--accent))]';
