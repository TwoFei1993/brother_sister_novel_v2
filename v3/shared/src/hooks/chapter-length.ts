export const DEFAULT_TARGET_CHAPTER_WORDS = 4000;

/** 标准章按固定区间验收，其他自定目标沿用 80%–140%。 */
export function chapterRange(target: number) {
  if(target===DEFAULT_TARGET_CHAPTER_WORDS)
    return {min:3000,max:5000,description:'标准章节全文 3000 至 5000 字，含上下限'};
  const min = Math.ceil(target * 80 / 100);
  const max = Math.floor(target * 140 / 100);
  return { min, max, description: `允许少写 20%、最多多写 40%，全文 ${min} 至 ${max} 字` };
}
