import type { DuanjuProject } from '@shared/duanju';
import { deliveryStamp, scriptIssues, visualIssues } from '@shared/duanju/delivery';
import { auditStoryboard } from '@shared/duanju/storyboard-audit';
import { HttpError } from '../../../middleware/validate';

export function assertReviewable(project: DuanjuProject, episodeId: string): void {
  if (!project.episodes.some(e => e.id === episodeId)) throw new HttpError(404, '集不存在');
  const issues = [...scriptIssues(project), ...visualIssues(project, episodeId)];
  if (!issues.length) {
    issues.push(...auditStoryboard(project, episodeId).filter(i => i.severity === 'error').map(i => i.message));
  }
  if (issues.length) throw new HttpError(422, issues.slice(0, 5).join('。'));
}

export function assertMergeReady(project: DuanjuProject, episodeId: string): void {
  assertReviewable(project, episodeId);
  if (project.deliveryReviews?.[episodeId] !== deliveryStamp(project, episodeId)) {
    throw new HttpError(422, '本集尚未复核或素材已变化，请在导出页逐镜核对当前版本');
  }
}
