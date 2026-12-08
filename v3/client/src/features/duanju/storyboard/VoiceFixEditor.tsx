/**
 * 台词读音修正表编辑器：模型念错的词 → 同音写法（如 道具→到具）。
 * 只改送进视频提示词的台词，字幕保持原词。每行一条，格式「原词=同音写法」。
 * 内置条目（道具→到具）始终生效，这里只维护本作品新增的。
 */
import { useState } from 'react';

import type { VoiceFixEntry } from '@shared/duanju';
import { BUILTIN_VOICE_FIXES } from '../lib/prompts/prompts-voice-fix';

export const parseVoiceFixes = (text: string): VoiceFixEntry[] =>
  text
    .split('\n')
    .map((l) => l.split('=').map((s) => s.trim()))
    .filter((p): p is [string, string] => p.length === 2 && !!p[0] && !!p[1] && p[0] !== p[1])
    .map(([from, to]) => ({ from, to }));

const formatVoiceFixes = (list: readonly VoiceFixEntry[]): string => list.map((f) => `${f.from}=${f.to}`).join('\n');

export default function VoiceFixEditor({
  value,
  onSave,
}: {
  value: readonly VoiceFixEntry[];
  onSave: (next: VoiceFixEntry[]) => void;
}) {
  const [text, setText] = useState(formatVoiceFixes(value));
  const builtin = BUILTIN_VOICE_FIXES.map((f) => `${f.from}→${f.to}`).join('、');
  return (
    <details className="max-w-3xl rounded-lg border border-dashed border-[hsl(var(--border-soft))] px-3 py-2 text-xs" data-testid="voice-fix-editor">
      <summary className="cursor-pointer text-[hsl(var(--fg-muted))]">
        台词读音修正（模型念错的词写成同音字；内置：{builtin}；数字自动转汉字）
      </summary>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onSave(parseVoiceFixes(text))}
        rows={3}
        placeholder={'每行一条：原词=同音写法，例如\n沈知予=沈知鱼'}
        aria-label="台词读音修正表"
        className="mt-2 w-full rounded border border-[hsl(var(--border-soft))] bg-transparent p-2 outline-none focus:border-[hsl(var(--accent))]"
      />
    </details>
  );
}
