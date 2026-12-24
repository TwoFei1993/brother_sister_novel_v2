/**
 * 角色配音面板的配音行列表（从 ../VoiceCastPane.tsx 拆出）：旁白 + 各角色一行，点击进入换声；纯展示，无 hook
 */
import { NARRATOR_VOICE_KEY } from '../../../../../lib/tts/voice-route';

import { voiceName } from './voiceName';

interface Props {
  /** 行序：旁白在前，其余为角色名 */
  rows: string[];
  cast: Record<string, string>;
  onPick: (name: string) => void;
}

export function CastRowList({ rows, cast, onPick }: Props) {
  return (
    <ul className="flex flex-col gap-1">
      {rows.map((name) => {
        const isNarrator = name === NARRATOR_VOICE_KEY;
        return (
          <li key={name}>
            <button
              type="button"
              onClick={() => onPick(name)}
              data-testid={isNarrator ? 'cast-row-narrator' : `cast-row-${name}`}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-[hsl(var(--bg))]"
            >
              <span className="min-w-0 flex-1 truncate">{isNarrator ? '旁白' : name}</span>
              <span className="shrink-0 rounded-full bg-[hsl(var(--accent))]/10 px-2 py-0.5 text-xs text-[hsl(var(--accent))]">
                {voiceName(cast[name])}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
