/**
 * 分镜环节 · 四宫格生图 prompt 组装（从 prompts-storyboard.ts 拆出）
 * buildGridPrompt（D7：一张 2×2 整图）：画风前缀与锁定 ∪ 出场人物外观锚点 ∪ 场景 ∪ 四格描述。
 */
import type { DuanjuCharacter, DuanjuProject, DuanjuShot } from '@shared/duanju';
import { stylePrefix, styleLock } from '../prompts-image';
import { applyEmotionGuardrails } from '../prompts-video-guardrails';
import { materialLine, subjectScaleLine } from '../prompts-dimensions';

export function buildGridPrompt(shot: DuanjuShot, gridParts: string[], project: DuanjuProject): string {
  const chars = shot.characterIds
    .map((cid) => project.characters.find((c) => c.id === cid))
    .filter((c): c is DuanjuCharacter => !!c);
  const scene = shot.sceneId ? project.scenes.find((s) => s.id === shot.sceneId) : undefined;
  const parts = (gridParts.length > 0 ? gridParts : ['起手动作', '动作进行', '高潮瞬间', '收势定格']).map(applyEmotionGuardrails);
  return [
    `${stylePrefix(project.style)}，四宫格分镜图（2×2 田字布局，四格之间细白分隔线，每格画同一镜头的连续动作瞬间）`,
    styleLock(project.style),
    chars.length > 0
      ? `【出场人物】${chars.map((c) => `${c.name}（${c.profile}）`).join('；')}——四格中同一人物形象必须完全一致`
      : '【纯场景】四格画面只有环境',
    scene ? `【场景】${scene.name}（${scene.spec}）` : '',
    `【镜头】景别：${shot.shotSize}；${subjectScaleLine(shot.shotSize)}；站位：${shot.staging}`,
    `第1格：${parts[0] ?? ''}`,
    `第2格：${parts[1] ?? ''}`,
    `第3格：${parts[2] ?? ''}`,
    `第4格：${parts[3] ?? ''}`,
    materialLine(project.style),
    '要求：每格只放一个核心动作，动作连贯，画面风格统一；四格机位与取景要有可见变化（轻微推进/视角偏移/景别收紧）；无文字水印',
  ]
    .filter(Boolean)
    .join('\n');
}
