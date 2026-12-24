/**
 * 分镜环节 · LLM 八项证据审查（从 prompts-storyboard.ts 拆出）
 * 机检通过后的人工级审查（drama-skills review-and-fixtures）：
 * buildReviewMessages 组装审查消息，parseReviewOutput 容错解析问题清单。
 */
import type { GenerateMessage } from '../../../../../api/llm';
import type { DuanjuProject, DuanjuShot } from '@shared/duanju';

const REVIEW_SYSTEM = `你是视频提示词审查员。按八项证据逐项审查给定镜头（每项必须引用分镜数据中的短引文作为证据，不靠数字数或动词个数判错）：
1. 起点一致：第一动作能否从上一镜 endState/镜头起点自然接上？
2. 动作与表演：人物、方向、接触、触发、处理、选择与落点是否可见且符合人物目标？
3. 时长负荷：时长内能否演完故事动作、对白与反应？
4. 摄影机与环境：运镜是否有叙事动机？是否只动了有依据的环境、未发明天气或事件？
5. 对白与声音：逐字台词、说话人与声音策略是否保持？
6. 终点与边界：运动终点是否逐项等于分镜终点？是否偷改时长或单镜藏切？
7. 分段与容器：四格是否同一连续视角、并集覆盖全镜时长？
8. 精简与纯净度：参考帧已承载的外观是否去重？是否只剩交付内容？
只输出 JSON 数组（无 markdown 无解释），每项问题：
{"severity":"blocker 或 warn","dimension":"八项之一","quote":"分镜数据中的短引文","impact":"对生成质量的影响","fix":"具体修订建议"}
无问题输出 []。`;

export function buildReviewMessages(
  shot: DuanjuShot,
  project: Pick<DuanjuProject, 'characters' | 'scenes' | 'style'>,
  prevShot?: Pick<DuanjuShot, 'index' | 'endState'>,
): GenerateMessage[] {
  const charList = project.characters.map((c) => `- ${c.name}：${c.profile}`).join('\n') || '（无角色清单）';
  const scene = shot.sceneId ? project.scenes.find((sc) => sc.id === shot.sceneId) : undefined;
  const shotJson = JSON.stringify(
    {
      index: shot.index, shotSize: shot.shotSize, cameraMove: shot.cameraMove,
      actionStart: shot.actionStart, actionEnd: shot.actionEnd, staging: shot.staging,
      dialog: shot.dialog, speaker: shot.speaker, onScreenText: shot.onScreenText,
      durationSec: shot.durationSec, gridParts: shot.gridParts, endState: shot.endState,
    },
    null,
    1,
  );
  return [
    { role: 'system', content: REVIEW_SYSTEM },
    {
      role: 'user',
      content: [
        prevShot ? `上一镜 S${prevShot.index} endState：${prevShot.endState}` : '（本镜为集内首镜，无上一镜）',
        scene ? `场景：${scene.name}（${scene.spec}）` : '（无场景绑定）',
        `角色清单：\n${charList}`,
        `画风：${project.style}`,
        `本镜分镜数据：\n${shotJson}`,
      ].join('\n\n'),
    },
  ];
}

export interface ReviewIssue {
  severity: 'blocker' | 'warn';
  dimension: string;
  quote: string;
  impact: string;
  fix: string;
}

/** 解析 LLM 审查输出（容错：剥 markdown 围栏、截取首个 JSON 数组；非法输出返回空并带 raw 便于调试） */
export function parseReviewOutput(raw: string): { issues: ReviewIssue[]; ok: boolean } {
  let text = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return { issues: [], ok: false };
  try {
    const arr = JSON.parse(text.slice(start, end + 1)) as unknown[];
    const issues = arr
      .filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
      .map((v): ReviewIssue => ({
        severity: v.severity === 'blocker' ? 'blocker' : 'warn',
        dimension: String(v.dimension ?? ''),
        quote: String(v.quote ?? ''),
        impact: String(v.impact ?? ''),
        fix: String(v.fix ?? ''),
      }));
    return { issues, ok: true };
  } catch {
    return { issues: [], ok: false };
  }
}
