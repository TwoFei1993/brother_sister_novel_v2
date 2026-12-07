/** 视频提示词守护规则（2026-11-27《谎言》EP001 实测事故沉淀）。
 *
 *  来源：本地通宵生产第一版成片被创作者点名的问题（详见 memory:duanju-video-production-pitfalls）。
 *  本文件为独立模块，避免与 prompts-video.ts 的在途开发冲突；
 *  接线方式：在 buildLocalVideoPrompt 组装 narrative 前对 parts/action 文本调用
 *  `applyEmotionGuardrails(text)`；在每段（多镜容器）组装切镜描述时引用 `SHOT_CUT_DISCIPLINE`；
 *  在无脸/特写构图提示词里引用 `SUBJECT_IDENTITY_ANCHOR`（见 prompts-image 侧同步规则）。
 */

/** 情绪/表情词 → 微表情肌肉动作（H3 会把「瞪眼/惊恐」类强词放大成夸张漫画脸）。
 *  键为常见中文分镜词（正则），值为英文微表情描述。未命中时原文透传。 */
export const EMOTION_MICRO: Array<[RegExp, string]> = [
  [/瞪眼|瞪大眼(睛)?|瞳孔地震/g, 'her eyes widen slightly, brows drawing together'],
  [/惊恐|惊骇|大惊/g, 'a flicker of alarm crosses her face, her lips parting slightly'],
  [/震惊|惊呆/g, 'she freezes for a beat, her gaze locked on it, lips slightly parted'],
  [/愤怒|暴怒|怒视/g, 'her jaw sets and her gaze turns cold and level'],
  [/崩溃|大哭|痛哭/g, 'tears well up without falling, her chin trembling faintly'],
  [/狂喜|大笑/g, 'the corners of her mouth lift into a bright closed-lip smile'],
  [/狰狞|凶狠/g, 'her expression hardens, her voice-level gaze never moving'],
];

/** 对文本应用微表情收敛（替换全部命中项；用于 actionStart/actionEnd/gridParts 翻译前）。 */
export function applyEmotionGuardrails(text: string): string {
  let out = text;
  for (const [re, micro] of EMOTION_MICRO) out = out.replace(re, micro);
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
