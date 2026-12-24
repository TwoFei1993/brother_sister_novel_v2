/** 对白分句/说话人拆分（drama-skills 协议）：dialog 用「；」分句、speaker 用「、」分名一一配对。
 *  句数多于名字时多余句子归最后一名；名字多于句子时多余说话人闭嘴。 */
export function splitDialogSpeakers(dialog: string, speaker: string): Array<{ name: string; line: string }> {
  const lines = dialog.split(/[；;]/).map((s) => s.trim()).filter(Boolean);
  const names = speaker.split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  return lines.map((line, i) => ({
    line,
    name: names[Math.min(i, names.length - 1)] ?? '',
  }));
}

/** 视频生成、审片与成片共用相对秒数。两秒开场留给动作和环境音。 */
export function dialogWindows(dialog: string, speaker: string, duration: number) {
  const pairs = splitDialogSpeakers(dialog, speaker);
  const total = pairs.reduce((n,p) => n+p.line.length,0);
  let used = 0;
  const cursor = () => 2 + Math.max(0,duration-2) * used / total;
  return pairs.map(pair => {
    const start = cursor();
    used += pair.line.length;
    return { ...pair, start, end:cursor() };
  });
}
