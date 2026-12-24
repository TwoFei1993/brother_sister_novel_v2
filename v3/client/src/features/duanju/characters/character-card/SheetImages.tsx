/**
 * 角色卡的设定图区（从 ../CharacterCard.tsx 拆出）：
 * - SheetUpload：隐藏的 file input（ref 对象由父组件创建并持有，父组件点按钮触发 click）+「上传回流」按钮
 * - SheetImageGrid：设定图候选网格，点选/取消主参考图
 * 两者均为纯展示，无 hook
 */
import type { ChangeEvent, RefObject } from 'react';
import { Star } from 'lucide-react';

import { duanjuFileUrl } from '../../../../api/duanju';
import type { DuanjuCharacter } from '@shared/duanju';

import type { SaveCharacter } from './common';

export function SheetUpload({
  fileRef,
  generating,
  onPicked,
}: {
  fileRef: RefObject<HTMLInputElement | null>;
  generating: boolean;
  onPicked: (e: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <>
      {/* 设定图区 */}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => void onPicked(e)}
      />
      <div className="mt-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={generating}
          className="flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-[hsl(var(--border-soft))] text-xs text-[hsl(var(--fg-muted))] disabled:opacity-40"
          data-testid="char-upload-sheet"
        >
          ⬆ 上传回流（外部生图归档）
        </button>
      </div>
    </>
  );
}

export function SheetImageGrid({ workId, character, save }: { workId: string; character: DuanjuCharacter; save: SaveCharacter }) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="char-sheets">
      {character.sheetImages.map((img) => {
        const isRef = character.refImageId === img.id;
        return (
          <div key={img.id} className="relative overflow-hidden rounded-lg border border-[hsl(var(--border-soft))]">
            <img src={duanjuFileUrl(workId, img.path)} alt={`${character.name} 设定图`} className="aspect-[3/2] w-full object-contain" />
            <button
              type="button"
              onClick={() => void save({ refImageId: isRef ? null : img.id })}
              className={`absolute left-1.5 top-1.5 flex h-7 items-center gap-1 rounded-full px-2 text-[11px] backdrop-blur ${
                isRef ? 'bg-[hsl(var(--accent))] text-[hsl(var(--accent-fg))]' : 'bg-black/50 text-white/90'
              }`}
              aria-label={isRef ? '取消主参考图' : '设为主参考图'}
            >
              <Star className={`h-3 w-3 ${isRef ? 'fill-current' : ''}`} aria-hidden />
              {isRef ? '主参考' : '设为参考'}
            </button>
          </div>
        );
      })}
    </div>
  );
}
