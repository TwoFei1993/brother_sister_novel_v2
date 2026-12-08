/**
 * 台词读音修正（2026-12-08 固化，来源：谎言v2 EP001 实测，memory: dialogue-acceptance-must-match-script）
 *
 * H3 对个别词有系统性语音替代（「道具」4 次渲染全部错成 救调/救掉/舅舅，换种子无用）。
 * 唯一验证有效的修法：台词里把该词写成同音字（道具→到具），同种子立即念对；字幕仍用原词。
 * 拼音注音无效且有害（「道具（dào jù）」反而错成「舅舅」），不用。
 *
 * 只作用于送进视频提示词 `<d>…</d>` 的那份台词文本；shot.dialog 原文（字幕、剧本）不动。
 */

export interface VoiceFix {
  /** 台词里的原词（字幕里仍是它） */
  from: string;
  /** 送进模型的同音写法 */
  to: string;
}

/** 内置：已实测验证的同音替换。新增条目必须同种子 A/B 验证过再加。 */
export const BUILTIN_VOICE_FIXES: readonly VoiceFix[] = [{ from: '道具', to: '到具' }];

const CN_DIGIT = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 逐位读法（年份、编号、电话）：2024 → 二零二四 */
const digitByDigit = (s: string): string => [...s].map((d) => CN_DIGIT[Number(d)]).join('');

/** 0–9999 的整数读法：22 → 二十二，105 → 一百零五，1200 → 一千二百 */
function intToCn(n: number): string {
  if (n < 10) return CN_DIGIT[n]!;
  if (n < 20) return `十${n % 10 === 0 ? '' : CN_DIGIT[n % 10]}`;
  const units: Array<[number, string]> = [[1000, '千'], [100, '百'], [10, '十']];
  let rest = n;
  let out = '';
  let needZero = false;
  for (const [u, ch] of units) {
    const q = Math.floor(rest / u);
    rest %= u;
    if (q > 0) {
      out += `${needZero ? '零' : ''}${CN_DIGIT[q]}${ch}`;
      needZero = false;
    } else if (out) {
      needZero = true;
    }
  }
  if (rest > 0) out += `${needZero ? '零' : ''}${CN_DIGIT[rest]}`;
  return out;
}

/** 阿拉伯数字 → 纯汉字（「22 岁」曾被念成「点胜岁」）：4 位且后接「年」逐位读，≥5 位逐位读，其余按整数读 */
export function numbersToChinese(text: string): string {
  return text.replace(/\d+/g, (m, offset: number, whole: string) => {
    if (m.length >= 5) return digitByDigit(m);
    if (m.length === 4 && whole[offset + 4] === '年') return digitByDigit(m);
    return intToCn(Number(m));
  });
}

/** 对台词应用读音修正：作品自定义表优先于内置表；再把数字转汉字。 */
export function applyVoiceFixes(text: string, extra: readonly VoiceFix[] = []): string {
  let out = text;
  for (const { from, to } of [...extra, ...BUILTIN_VOICE_FIXES]) {
    if (from && to && from !== to) out = out.split(from).join(to);
  }
  return numbersToChinese(out);
}
