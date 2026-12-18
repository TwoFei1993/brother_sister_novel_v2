/**
 * 分镜整集机检（2026-12-08 规则固化）：把分散的校验器合成一个入口，供分镜页与流水线显示。
 * 纯规则零成本、不阻塞写入；返回人话提示列表（空 = 通过）。
 *
 * 组成：
 * - validateStoryboardIssues：时长带宽 / 单格字数 / 台词预算 / 裸情绪词 / 必崩运镜 / 钩子密度 …
 * - validateEpisodeDuration：时长闭合（有目标总时长时比对）
 * - 景别阶梯：相邻镜景别与运镜都相同
 * - 对口型段偏长：有台词的镜超过 7 秒（124 帧≈5.2 秒的对口型段最稳）
 * - 字幕卡：黑屏/字幕卡由剪辑烧录，不进视频生成
 */
import type { DuanjuCharacter, DuanjuShot } from '@shared/duanju';
import { checkFightShots } from './fight-check';
import { validateEpisodeDuration } from './prompts/prompts-dimensions';
import { validateStoryboardIssues } from './prompts/prompts-storyboard';

export const LIP_SYNC_MAX_SEC = 7;

export function checkEpisodeStoryboard(
  shots: DuanjuShot[],
  targetSec?: number,
  characters?: Pick<DuanjuCharacter, 'id' | 'name'>[],
  scenes?: readonly { id: string }[],
): string[] {
  const sorted = [...shots].sort((a, b) => a.index - b.index);
  const issues = [...validateStoryboardIssues(sorted), ...checkFightShots(sorted, characters ?? [])];
  // 「未标时长」已由 validateStoryboardIssues 逐镜报告，这里只取总量闭合
  issues.push(...validateEpisodeDuration(sorted, targetSec).filter((m) => !m.includes('未标时长')));
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (a.shotSize === b.shotSize && a.cameraMove === b.cameraMove) {
      issues.push(`S${b.index} 与上一镜同景别（${b.shotSize}）同运镜（${b.cameraMove}）——相邻镜头要换景别或机位，否则像同一镜头重复`);
    }
  }
  const cast = characters && new Set(characters.map(c => c.id));
  const locations = scenes && new Set(scenes.map(scene => scene.id));
  for (const s of sorted) {
    if (cast && s.characterIds.some(id => !cast.has(id))) {
      issues.push(`S${s.index} 角色引用失效，请在出场角色中移除旧条目并重新选择。`);
    }
    if (locations && s.sceneId && !locations.has(s.sceneId)) {
      issues.push(`S${s.index} 场景引用失效，请重新选择场景。`);
    } else if (locations?.size && !s.sceneId) {
      issues.push(`S${s.index} 未绑定场景，如需保持空间一致，请选择场景。`);
    }
    if ((s.dialog ?? '').trim() && s.durationSec !== undefined && s.durationSec > LIP_SYNC_MAX_SEC) {
      issues.push(`S${s.index} 有台词但时长 ${s.durationSec}s——对口型段 5 秒左右最稳，建议拆成两镜`);
    }
    if ((s.gridParts ?? []).some((p) => /黑屏|字幕卡|cut to black/i.test(p))) {
      issues.push(`S${s.index} 含黑屏/字幕卡——这类画面由剪辑烧录，不要进视频生成`);
    }
  }
  return issues;
}
