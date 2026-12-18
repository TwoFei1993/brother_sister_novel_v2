/** 正文按去空白字符计数。先乘再除避免 3000 × 1.4 一类浮点边界误差。 */
export function chapterRange(target: number) {
  const min = Math.ceil(target * 80 / 100);
  const max = Math.floor(target * 140 / 100);
  return { min, max, description: `允许少写 20%、最多多写 40%，全文 ${min} 至 ${max} 字` };
}
