/**
 * 短剧分镜帧 VLM 质检（自 client/src/api/duanju.ts 拆出，P3：glm-4v 免费档，身份漂移自动哨兵）
 */
import { apiFetch } from '../client';

export interface QcFrameResult {
  score: number;
  verdict: string;
  issues: string[];
  raw?: string;
}

/** 分镜帧 vs 定妆照身份一致性打分（server 调智谱 glm-4v-flash；0-100，<70 建议重roll） */
export async function qcDuanjuFrame(workId: string, refPath: string, framePath: string): Promise<QcFrameResult> {
  const r = await apiFetch<QcFrameResult>(`/api/works/${workId}/duanju/qc-frame`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refPath, framePath }),
  });
  return r;
}
