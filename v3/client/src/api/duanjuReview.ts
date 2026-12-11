/**
 * 审片意见 API（2026-12-11 审片页）：reviewNotes 的增删改，返回最新 project 供 store.adopt。
 * schema 见 @shared/duanju（duanju/review.ts）；路由见 server routes/duanju/review.ts。
 */
import { apiFetch } from './client';
import type { DuanjuProject, ReviewNote } from '@shared/duanju';

export interface ReviewNoteDraft {
  targetType: ReviewNote['targetType'];
  targetId: string;
  timeSec: number;
  frameNo: number;
  text: string;
}

/** 新增意见：server 校验目标实体存在，返回 { note, project } */
export function addReviewNote(workId: string, draft: ReviewNoteDraft): Promise<{ note: ReviewNote; project: DuanjuProject }> {
  return apiFetch<{ note: ReviewNote; project: DuanjuProject }>(`/api/works/${workId}/duanju/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  });
}

/** 改内容 / 标已修复：返回 { project } */
export function updateReviewNote(
  workId: string,
  noteId: string,
  patch: { text?: string; status?: ReviewNote['status'] },
): Promise<{ project: DuanjuProject }> {
  return apiFetch<{ project: DuanjuProject }>(`/api/works/${workId}/duanju/review/${noteId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

/** 删除意见：返回 { project } */
export function deleteReviewNote(workId: string, noteId: string): Promise<{ project: DuanjuProject }> {
  return apiFetch<{ project: DuanjuProject }>(`/api/works/${workId}/duanju/review/${noteId}`, {
    method: 'DELETE',
  });
}
