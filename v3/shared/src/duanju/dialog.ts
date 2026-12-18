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
