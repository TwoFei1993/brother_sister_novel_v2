/**
 * 角色卡的外观档案与连续性锁面输入（从 ../CharacterCard.tsx 拆出）：非受控输入，失焦时调 save 提交；纯展示，无 hook
 */
import type { DuanjuCharacter } from '@shared/duanju';

import { inputCls, type SaveCharacter } from './common';

interface Props {
  character: DuanjuCharacter;
  save: SaveCharacter;
}

export function ProfileFields({ character, save }: Props) {
  return (
    <>
      <textarea
        defaultValue={character.profile}
        onBlur={(e) => {
          if (e.target.value !== character.profile) void save({ profile: e.target.value });
        }}
        placeholder="外观锚点：年龄身份/发色发型/瞳色/体型/标志性服装配饰——生图人物一致性的事实源"
        rows={3}
        className={`${inputCls} mt-2`}
        aria-label="角色档案"
      />

      {/* 连续性锁面（drama-skills P1-8）：跨镜不变外观的最小英文名词短语，逐字注入每帧/视频 prompt——字符串级一致防转述漂移 */}
      <input
        defaultValue={character.lockPhrase ?? ''}
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v !== (character.lockPhrase ?? '')) void save({ lockPhrase: v || undefined });
        }}
        placeholder="连续性锁面（英文短语，如 long silver braid, amber eyes, navy school uniform）——逐字注入所有帧与视频提示词"
        className={`${inputCls} mt-2 font-mono text-xs`}
        aria-label="连续性锁面"
        data-testid="char-lock-phrase"
      />
    </>
  );
}
