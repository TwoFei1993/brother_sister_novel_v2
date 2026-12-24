export const unitLabels = {
  passed:'章节通过', pending:'章节待核对',
  input: '文本输入 · 千字符', output: '文本输出 · 千字符', seedream: 'Seedream · 张',
  zhipu: '智谱生图 · 张', voice: '云配音 · 千字符', video: '归档视频 · 镜', local: '本地分镜及设定图 · 张',
} as const;
export type Unit = keyof typeof unitLabels;
export interface Usage { unit: Unit; model: string; quantity: number }
export function cost(row: Usage, price: number) {
  const scale = ['input', 'output', 'voice'].includes(row.unit) ? 1000 : 1;
  return row.quantity * price / scale;
}
export interface RecentTask {
  id: string; workId?: string; label?: string; createdAt: number; status: string;
  done?: number; note?: string;
}
