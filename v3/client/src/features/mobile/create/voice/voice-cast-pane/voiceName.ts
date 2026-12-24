/**
 * 音色 id → 展示名（从 ../VoiceCastPane.tsx 拆出，父组件与各展示区块共用）：未知 id 原样展示
 */
import { ALL_VOICES } from '../../../../../lib/tts/mobile-cast';

export function voiceName(id: string | undefined): string {
  if (!id) return '未设置';
  return ALL_VOICES.find((v) => v.id === id)?.name ?? id;
}
