/**
 * 武戏视频提示词规则（2026-12-08 固化，来源：「seedance 武打 skill」调研，memory: duanju-quality-research-10-articles）
 *
 * 打斗是物理事件，不是画面。五条规则对应五种常见崩坏：
 * 1 开局站桩 → 第 0 秒就在发力
 * 2 打空气   → 每击必有结果（命中/格挡/闪避/拆招/反击 五选一），对手每镜 2-4 次有效应对
 * 3 单薄冲击波 → 冲击带空气压缩、空间凹陷、环形爆震、碎片扇形喷射、环境破坏等物理项
 * 4 伤不延续 → 重击后写具体代价，下一镜承接（由 STATE_CARRY_LINE 接线）
 * 5 串脸串兵器 → 全文直呼姓名，换位后带 2-3 字外貌锚词
 * 另：运镜与动作分开写；声音写远近；全部用正向描述（H3 对否定词根敏感）。
 */

/** 打斗镜检测：只认明确的战斗动词/兵器接触，不含「击/拳/挡」这类单字（会误触日常动作） */
export const FIGHT_RE =
  /斩|劈|挥剑|出剑|拔剑|抽剑|横扫|挑剑|格挡|拆招|闪避|剑光|剑锋|剑脊|利爪|爪扣|拳击|踢向|一脚|拳头|砍|刺向|刺穿|电弧|锁链|气带|光盾|魂火|爆开|冲击波/;

/** 0 秒即发力：首帧已在动作中段 */
const FIGHT_START_LINE =
  'The action is already in full motion from the very first frame — the blade, claw or fist is mid-strike at 0.00 seconds, bodies already committed to the exchange.';

/** 末态仍在动：实测模型做完主冲击就站桩，要求动作持续到最后一帧 */
const FIGHT_END_LINE =
  'The action keeps moving until the very last frame; the shot ends mid-motion with the bodies still travelling and the camera still moving.';

/** 每击必有结果 + 对手应对 */
const FIGHT_RESULT_LINE =
  'Every strike resolves with exactly one clear result — a hit, a block, a dodge, a parry or a counter — and the opponent answers with two to four effective responses within this shot.';

/** 冲击物理项（人身兵刃版：取文章七项里与写实相容的部分） */
const FIGHT_IMPACT_LINE =
  'At each contact point the air compresses into a ring-shaped shock, sparks and fragments fan outward from the clash, dust and loose debris burst off the ground, the floor or wall shows a fresh dent or scrape, robes and hair whip in the shockwave, and the struck side is driven back half a step with the wrist or arm shuddering.';

/** 节奏：正常速度 + 动作密度（h3-fight / Work-Fisher：写慢动作模型会把整段拉长；每 0.5–1 秒要有新的有效动作；双方都出手） */
const FIGHT_PACE_LINE =
  'Every action runs at natural full speed in real time; a new effective action lands every half second to one second, both fighters keep attacking and answering continuously, and each move uses the result of the previous one.';

/** 四拍节奏（2026-12-11 文章「120 个导演级分镜」对照补：打得好看是因为有停顿——交手回合之间留一拍可见的间歇，动作才有标点） */
const FIGHT_BEAT_LINE =
  'The fight reads in four-beat measures: each exchange of strike and answer is followed by one short visible beat — half a second where stances settle, dust drifts and the fighters lock eyes — before the next exchange begins, giving the action clear punctuation.';

/** 轴线句（2026-12-10 文章二/三对照补）：固定轴线一侧，左右站位与光源方向不翻转——机检/评审反复报月亮跳、换位、疑似越轴 */
export const FIGHT_AXIS_LINE =
  'The whole shot is filmed from one fixed side of the action axis: each fighter keeps the left or right position stated above from the first frame to the last, the camera stays on this one side for the entire shot, and the moonlight and every wall keep the same direction throughout.';

/** 微运镜句（2026-12-10 文章一/三对照补）：机位锁死被评审报站桩冻结——改为全程小幅连续运镜，人不出画（全文正向） */
export const FIGHT_CAMERA_LINE =
  'The camera keeps one slow continuous move for the whole shot — a subtle push-in of about five percent with a slight handheld drift — staying with the two fighters and keeping them fully inside the frame from the first frame to the last.';

/** 兵器守恒句（2026-12-10 文章三坑 4 对照补）：兵器数量与归属写死，防多出枪头/换兵器 */
export const FIGHT_WEAPON_LINE =
  'Weapons stay constant: each fighter uses only the single weapon stated in their profile, held in the hand stated there, for every strike in this shot.';

/** 打斗声音：远近分层，正向列出；随时间演化（文章一：声音三层且随时间码变化） */
export const FIGHT_SOUNDSCAPE =
  'close-up metal scrape and ringing blade clash with a short 0.2-0.4 second echo off the walls, sharp cloth whips, heavy footfalls on damp stone, breath and grunts of effort, distant wind; the impacts grow sharper and louder toward the final exchange, then settle into fading echoes';

export interface FighterAnchor {
  name: string;
  /** 2-3 字外貌锚词（如「玄铁重渊」）；来源 identityMark，缺省取 lockPhrase */
  anchor: string;
}

/** 换位锚词行：全文直呼姓名，每次换位后带外貌锚词，防两人串脸串兵器 */
export function fighterAnchorLine(chars: Array<{ name: string; identityMark?: string; lockPhrase?: string }>): string | null {
  const list = chars
    .map((c) => ({ name: c.name, anchor: (c.identityMark ?? c.lockPhrase ?? '').trim() }))
    .filter((c) => c.anchor);
  if (list.length < 2) return null;
  return `Fighters are always called by name; after every fast change of position each is recognised again by their anchor — ${list
    .map((c) => `${c.name}: ${c.anchor}`)
    .join('; ')}. Their clothing colours and weapons stay sharply different from each other.`;
}

/** 武戏叙事段（顺序：0 秒发力 → 每击结果 → 四拍节奏 → 冲击物理） */
export function fightNarrativeLines(): string[] {
  return [FIGHT_START_LINE, FIGHT_RESULT_LINE, FIGHT_PACE_LINE, FIGHT_BEAT_LINE, FIGHT_IMPACT_LINE, FIGHT_END_LINE];
}

/**
 * 单人持械戒备镜的轻量武戏段（2026-12-14 镜 1 实测 4/10 教训）：
 * 单人镜没有对手，「每击必有结果/对手应对/冲击物理」会诱导模型凭空造对手对着空气砍。
 * 只保留「0 秒发力 + 末态在动」防站桩，武器只做持握与戒备动作。
 */
export function fightSoloLines(): string[] {
  return [
    FIGHT_START_LINE,
    'The weapon stays in its carried state — drawn for readiness and held in a guard stance, with no strikes thrown and no opponent engaging; the only actions are turning, scanning the surroundings and giving commands.',
    FIGHT_END_LINE,
  ];
}

/** 武戏附加段（轴线 / 微运镜 / 兵器守恒）：2026-12-10 六篇文章对照固化，见 docs/武戏制作经验.md */
export function fightAxisAndCameraLines(): string[] {
  return [FIGHT_AXIS_LINE, FIGHT_CAMERA_LINE, FIGHT_WEAPON_LINE];
}
