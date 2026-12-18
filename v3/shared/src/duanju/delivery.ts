import { z } from 'zod';
import type { DuanjuProject, ReviewCards } from '../duanju';

export const reviewFields = ['summary', 'conflict', 'characterRelations', 'eventChain', 'emotionPoints', 'visualActions'] as const;
export const deliverySchema = z.strictObject({
  revision: z.number().int().positive(),
  shotIds: z.array(z.string().min(1)),
});

export function filled(cards: ReviewCards, key: typeof reviewFields[number]): boolean {
  const v = cards[key];
  return Array.isArray(v) ? v.some(line => line.trim()) : !!v?.trim();
}

export function scriptIssues(p: DuanjuProject): string[] {
  if (!p.script?.confirmed || !p.script.text.trim()) return ['请先保存非空剧本并自主定稿'];
  const c = p.reviewCards;
  const count = c ? reviewFields.filter(k => c.confirmed?.[k] && filled(c, k)).length : 0;
  const issues = count < 6 ? [`请到剧本区逐项核对审核卡（已确认 ${count}/6）`] : [];
  if (c?.riskReplacements?.some(r => !r.status || r.status === 'pending')) issues.push('请先处理剧本中待确认的替换建议');
  return issues;
}

export function visualIssues(p: DuanjuProject, episodeId: string): string[] {
  const shots = p.shots.filter(s => s.episodeId === episodeId);
  const issues: string[] = [];
  if (!shots.length) issues.push('本集还没有分镜');
  for (const shot of shots) {
    const tag = 'S' + shot.index;
    if (!shot.finalVideo?.path) issues.push(tag + ' 尚未上传成品');
    const frames = shot.frames ?? [];
    if (frames.length && !shot.gridImage && (frames.length !== 4 || ![1,2,3,4].every(i=>frames.some(f=>f.index===i)))) {
      issues.push(tag + ' 分帧不完整，请补齐四帧后核对');
    }
    const uploaded = shot.finalVideo?.uploadedAt;
    if (uploaded && (frames.some(f => f.image.createdAt > uploaded) || (shot.gridImage?.createdAt ?? 0) > uploaded)) {
      issues.push(tag + ' 关键帧晚于视频，请按当前版本重新核对并回传视频');
    }
  }
  const ids = new Set(shots.map(s => s.id));
  const open = (p.reviewNotes ?? []).filter(n => n.status === 'open' &&
    (n.targetType === 'episode' ? n.targetId === episodeId : ids.has(n.targetId)));
  if (open.length) issues.push(`本集还有 ${open.length} 条未解决的审片意见`);
  return issues;
}

/** 只纳入本集的输入。排除成片输出和全局版本号，防止合成自身或无关集的编辑撤销审核。 */
export function deliveryStamp(p: DuanjuProject, episodeId: string): string {
  const shots = p.shots.filter(s => s.episodeId === episodeId);
  const episode = p.episodes.find(e => e.id === episodeId);
  const shotIds = new Set(shots.map(s => s.id));
  const notes = p.reviewNotes?.filter(n => n.targetType === 'episode' ? n.targetId === episodeId : shotIds.has(n.targetId)) ?? [];
  const actors = new Set(shots.flatMap(s => s.characterIds ?? []));
  const locations = new Set(shots.map(s => s.sceneId));
  const props = new Set(shots.flatMap(s => s.propIds ?? []));
  const content = JSON.stringify([
    notes, p.script, p.style, p.visualSignature, p.voiceFixes, p.reviewCards,
    { ...episode, mergedVideo: undefined }, shots,
    p.characters?.filter(c => actors.has(c.id)), p.scenes?.filter(s => locations.has(s.id)),
    p.props?.filter(t => props.has(t.id)),
  ]);
  // 用于提示输入变化，权限与并发另由作者鉴权、版本锁控制。
  let a = 2166136261, b = 5381;
  for (let i = 0; i < content.length; i++) {
    const c = content.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 33) ^ c;
  }
  return [content.length, a >>> 0, b >>> 0].join('-');
}

/** 剧本原文变化需全量复审；单卡变化只撤销本卡。空内容和修改当次不可直接盖章。 */
export function invalidateReviews(prev: DuanjuProject, next: DuanjuProject): void {
  const changed = prev.script.text !== next.script.text || prev.script.scope !== next.script.scope;
  if (changed || prev.reviewCards !== next.reviewCards) {
    const votes = changed ? {} : { ...next.reviewCards.confirmed };
    for (const k of reviewFields) {
      if (!filled(next.reviewCards, k) || JSON.stringify(prev.reviewCards[k]) !== JSON.stringify(next.reviewCards[k])) {
        delete votes[k];
      }
    }
    next.reviewCards = { ...next.reviewCards, confirmed: votes };
  }
  if (prev.deliveryReviews) {
    next.deliveryReviews = Object.fromEntries(Object.entries(prev.deliveryReviews).filter(([id, stamp]) =>
      next.episodes.some(e => e.id === id) && stamp === deliveryStamp(next, id)));
  }
}
