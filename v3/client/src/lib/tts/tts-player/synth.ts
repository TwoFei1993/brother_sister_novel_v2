/**
 * 听书逐段合成（从 ../tts-player.ts 拆出）：单段文本 → 可播放音频 URL
 * （双引擎路由：MiniMax 走服务端转发、Edge 走 easyvoice），以及带退避重试的合成包装。无模块级状态。
 */
import { useSettingsStore } from '../../../stores/settings';
import { engineOf, synthVoiceOf } from '../mobile-cast';

function easyvoiceBase(): string {
  const url = useSettingsStore.getState().config?.ttsBaseUrl;
  return (typeof url === 'string' ? url : '').replace(/\/+$/, '');
}

/** 单段合成 → 可播放音频 URL（speed：MiniMax 走 speed 参数、Edge 走 rate 百分比）。
 *  导出供音色试听复用（voice-preview）——双引擎路由只此一份 */
export async function synthParaUrl(text: string, castId: string, speed: number): Promise<string> {
  if (engineOf(castId) === 'minimax') {
    const res = await fetch('/api/tts/minimax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voiceId: synthVoiceOf(castId), speed }),
    });
    if (!res.ok) throw new Error(`TTS ${res.status}`);
    return URL.createObjectURL(await res.blob());
  }
  const base = easyvoiceBase();
  if (!base) throw new Error('未配置 TTS 服务地址，请到设置页填写');
  const percent = Math.round((speed - 1) * 100);
  const res = await fetch(`${base}/api/v1/tts/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice: synthVoiceOf(castId), rate: `${percent >= 0 ? '+' : ''}${percent}%` }),
  });
  if (!res.ok) throw new Error(`TTS 服务请求失败（${res.status}）`);
  const data = (await res.json()) as { success?: boolean; message?: string; data?: { audio?: string } };
  if (!data.success || !data.data?.audio) throw new Error(data.message || 'TTS 音频生成失败');
  const audio = data.data.audio;
  return /^https?:\/\//.test(audio) ? audio : `${base}${audio.startsWith('/') ? '' : '/'}${audio}`;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms));

export async function synthWithRetry(text: string, castId: string, speed: number, alive: () => boolean): Promise<string | null> {
  for (const delay of [0, 1000, 3000]) {
    if (delay) await sleep(delay);
    if (!alive()) return null;
    try {
      return await synthParaUrl(text, castId, speed);
    } catch {
      /* 退避后重试 */
    }
  }
  return null;
}
