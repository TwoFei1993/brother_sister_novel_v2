/** 视频提示词守护规则（2026-11-27《谎言》EP001 实测事故沉淀；2026-12-08 调研落地扩展）。
 *
 *  来源：本地通宵生产第一版成片被创作者点名的问题（详见 memory:duanju-video-production-pitfalls）
 *  + 2026-12-08 十篇调研（情绪词→物理量、H3 必崩运镜清单）。
 *  接线方式（已接线）：buildLocalVideoPrompt 组装 narrative 前对 parts/action 文本调用
 *  `applyEmotionGuardrails(text)`；cameraMove 先过 `sanitizeCameraMove` 收敛危险运镜。
 *  其余导出（SHOT_CUT_DISCIPLINE / SUBJECT_IDENTITY_ANCHOR）供图像/组装侧按需引用。
 */

/** 情绪/表情词 → 微表情肌肉动作（H3 会把「瞪眼/惊恐」类强词放大成夸张漫画脸）。
 *  键为常见中文分镜词（正则），值为**无主语状语式**英文微表情短语——嵌入中文句作状语
 *  （「林晚瞪眼，后退半步」→「林晚, eyes widening slightly with brows drawing together, 后退半步」），
 *  不带 her/she 主语，男女角色通用。未命中时原文透传。 */
export const EMOTION_MICRO: Array<[RegExp, string]> = [
  [/瞪眼|瞪大眼(睛)?|瞳孔地震/g, 'upper eyelids lifted a little, brows level, gaze fixed forward'],
  [/惊恐|惊骇|大惊/g, 'a flicker of alarm in the eyes, lips pressed together, breath held'],
  [/震惊|惊呆/g, 'freezing for a beat, gaze locked on it, lips pressed together'],
  [/愤怒|暴怒|怒视/g, 'jaw setting, gaze turning cold and level'],
  [/崩溃|大哭|痛哭/g, 'tears welling up without falling, chin trembling faintly'],
  [/狂喜|大笑/g, 'corners of the mouth lifting into a bright closed-lip smile'],
  [/狰狞|凶狠/g, 'expression hardening, gaze level and unblinking'],
  [/紧张|不安/g, 'shoulders tightening, fingers fidgeting at the sleeve hem'],
  [/伤心|难过|悲痛/g, 'gaze dropping downward, jaw slack, breath unsteady'],
  [/害怕|恐惧/g, 'breath catching, shoulders pulling back half an inch, eyes fixed on the threat'],
];

/** 对文本应用微表情收敛（替换全部命中项；用于 actionStart/actionEnd/gridParts 进提示词前）。 */
export function applyEmotionGuardrails(text: string): string {
  let out = text;
  for (const [re, micro] of EMOTION_MICRO) out = out.replace(re, micro);
  return out;
}

/** 裸情绪词检测表（供分镜机检用）：分镜格/动作描述里出现这些词说明写的是结论不是画面。
 *  与 EMOTION_MICRO 同源——引擎会兜底转译，但机检仍提示创作者改写（转译是保底不是掩盖）。 */
export const BARE_EMOTION_RE =
  /瞪眼|瞳孔地震|惊恐|惊骇|大惊|震惊|惊呆|愤怒|暴怒|怒视|崩溃|痛哭|狂喜|狰狞|凶狠|紧张|不安|伤心|难过|悲痛|害怕|恐惧|忧郁|复杂的心情|情绪激动/;

/** H3 必崩运镜清单（2026-12-08 调研：官方 skill 禁用项）——360° 全速环绕 / 剧烈震动 / 急速变焦必崩，
 *  写进禁用项比事后重跑省事。键为检测正则，值为收敛后的安全运镜（中文，回填 cameraMove 前用）。 */
export const DANGEROUS_CAMERA: Array<[RegExp, string]> = [
  [/360|环绕一周?|全速环绕|绕着?.{0,6}旋转/, '缓慢小幅度横移'],
  [/剧烈?震动|猛烈晃动|手持狂抖/, '轻微手持晃动感'],
  [/急速变焦|快速变焦|猛推镜头|突然推近/, '缓慢推近'],
];

/** 危险运镜收敛：命中 DANGEROUS_CAMERA 时替换为安全运镜并返回；未命中原样返回。 */
export function sanitizeCameraMove(move: string): string {
  let out = move;
  for (const [re, safe] of DANGEROUS_CAMERA) out = out.replace(re, safe);
  return out;
}

/** 段内切镜纪律（10 秒容器最多 1 个切点；切点越多脸漂移与急促感越强）。
 *  H3 ref2va 实测：段内 2-4 个 in-shot cuts 会切镜急促且后半段脸漂。 */
export const SHOT_CUT_DISCIPLINE =
  'The shot holds as ONE continuous take with at most one in-shot cut; ' +
  'camera movement stays within slow push-in, slow pull-out or a small-amplitude pan.';

/** 画面内人物身份锚定（无脸/特写构图也必须声明，防模型把入画人物画成西人轮廓）。
 *  subjectDescription 例：'the young East Asian woman (Lin Wan), long straight matte-black hair, bare face'。 */
export const SUBJECT_IDENTITY_ANCHOR = (subjectDescription: string): string =>
  `Every person visible in this frame is ${subjectDescription} — East Asian features throughout; ` +
  'no other person, silhouette or profile appears in the frame.';

/** 跨镜状态承接句（2026-12-08 调研「伤不延续」解法）：上一镜 endState 含受伤/湿衣/持物时，
 *  本镜开场必须显式承接。stateText 例：「右手仍捂着肩伤，呼吸未平」。 */
export const STATE_CARRY_LINE = (stateText: string): string =>
  `Carry-over state from the previous shot, visible from the first frame and unchanged until an on-screen cause alters it: ${stateText}.`;
