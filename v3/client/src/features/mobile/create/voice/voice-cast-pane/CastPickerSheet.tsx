/**
 * 角色配音面板的换声弹层（从 ../VoiceCastPane.tsx 拆出）：全量音色（Edge 免费 + MiniMax 全量）；纯展示，无 hook
 */
import { NARRATOR_VOICE_KEY } from '../../../../../lib/tts/voice-route';

import VoicePicker from '../../../VoicePicker';

interface Props {
  /** 正在换声的行（旁白 key 或角色名） */
  picking: string;
  /** 该行当前音色 id（未设为空串） */
  current: string;
  onAssign: (voice: string) => void;
  onClose: () => void;
}

export function CastPickerSheet({ picking, current, onAssign, onClose }: Props) {
  return (
    <div className="m-fade fixed inset-0 z-50 flex items-end bg-black/40" onClick={onClose}>
      <div
        className="m-sheet max-h-[75vh] w-full overflow-y-auto rounded-t-2xl bg-[hsl(var(--surface))] p-4 pb-8"
        onClick={(e) => e.stopPropagation()}
        data-testid="cast-sheet"
      >
        <h3 className="mb-2 text-sm font-semibold">为「{picking === NARRATOR_VOICE_KEY ? '旁白' : picking}」选择音色</h3>
        <VoicePicker current={current} onChange={onAssign} />
      </div>
    </div>
  );
}
