/**
 * 视频提示词库（A1/A2 升级，2026-11-14 对比学习产出；v4 = 2026-11-20 官方指南对齐）
 *
 * 依据：HuggingFace MiniMaxAI/MiniMax-H3 官方 VIDEO_PROMPT_WRITING_GUIDE_base_en.md 全文（v4 逐条对齐）
 * - 首行指令官方精确句式：i2v「…<Picture 1> (from [Shot 1]) is fully referenced.」/ flf2v「How the
 *   reference pictures align … Picture 1 (from Shot 1) aligns with the 0.00-second mark …」
 * - 三核心字段名：integrated_multimodal_description / overall_soundscape / non_diegetic_music
 * - 相机运动三维度（类型+幅度+速度）官方词表，嵌入叙事而非独立标签堆叠
 * - 单镜头时间推进用官方 MM:SS.mmm 时刻（At 00:02.000, …），不用时间段戳
 * v2/v3 保留项：人物规格交叉验证 + 锁面逐字 + (S1) 说话人绑定 + 同框闭嘴 + 画面文字边界 + 正向声音。
 * 铁律不变：H3 对否定不敏感、对词根敏感——禁「no X」，一律正向描述（A2）。
 */
import type { DuanjuCharacter, DuanjuProject, DuanjuShot } from '@shared/duanju';
import { applyEmotionGuardrails, sanitizeCameraMove, STATE_CARRY_LINE } from './prompts-video-guardrails';
import { applyVoiceFixes, type VoiceFix } from './prompts-voice-fix';
import { FIGHT_RE, FIGHT_SOUNDSCAPE, fightAxisAndCameraLines, fightNarrativeLines, fightSoloLines, fighterAnchorLine } from './prompts-video-fight';

/** 运镜量化映射（v4 官方三维度词表）：类型 + 幅度 + 速度 → 自然英语镜头语言 */
const CAMERA_QUANTIFY: Record<string, string> = {
  固定: 'holds a static shot, camera position and lens still',
  推: 'pushes in with small amplitude at slow speed',
  拉: 'pulls out with small amplitude at slow speed',
  摇: 'pans with medium amplitude at slow speed',
  移: 'trucks sideways with medium amplitude at slow speed',
  跟: 'does a tracking shot following the moving subject at normal speed',
};

const quantifyCamera = (move: string): string => CAMERA_QUANTIFY[move] ?? `camera: ${move}`;

/** 视角斜角（官方 skill camera-specs-15rules 空间铁律）：中景/全景 30-60 度斜角建纵深，禁 90 度正侧面街机感 */
const obliqueAngleOf = (shotSize: string): string =>
  shotSize === '中景' || shotSize === '全景'
    ? ', filmed from a 30-60-degree oblique angle for depth rather than a flat side-on view'
    : '';

/** 灯光行（官方 skill lighting-and-antifake）：从场景/站位描述推断光源，输出「物理来源 + 方向 + 阴影漫反射」。
 *  具体光源优先于泛化（烛火/霓虹/灯管先于窗光/夜灯）；推断不出光源就不注入（不发明）。
 *  日景防冷光转译：冷白光/冰蓝光 → 低饱和影调 + 青灰漫射阴影 + 逆光轮廓光。 */
const LIGHT_SOURCES: Array<[RegExp, string]> = [
  [/月光|月色|冷月/, 'cold moonlight falling from above and to one side, with a silver rim light along edges and blades'],
  [/水晶|吊灯|宴会厅/, 'crystal chandelier light from above, with warm reflections on glass and skin'],
  [/烛/, 'a single candle flame close by, warm and flickering'],
  [/霓虹/, 'neon sign reflections from outside the window, tinting one side of the frame'],
  [/荧光灯|灯管/, 'overhead white fluorescent tubes, flat and institutional'],
  [/屏幕|手机光/, 'the cold glow of the phone screen, close to the face'],
  [/窗|天光|白天/, 'overcast daylight through the window panes, falling in from one side'],
  [/夜|晚|台灯|室内/, 'warm tungsten lamplight from one side of the room'],
];
const COLD_LIGHT_RE = /(冷白光|冰冷蓝光|刺眼冷光|cold white light|icy blue light)/g;
const COLD_LIGHT_FIX = 'a low-saturation grade with cool-grey diffuse shadows and a backlit rim light';

export function lightingLine(sceneSpec?: string, staging?: string): string | null {
  const text = `${sceneSpec ?? ''} ${staging ?? ''}`.replace(COLD_LIGHT_RE, COLD_LIGHT_FIX);
  const hit = LIGHT_SOURCES.find(([re]) => re.test(text));
  if (!hit) return null;
  return `The only light source is ${hit[1]}; shadows fall in soft cool-grey diffusion and keep readable detail.`;
}

/** 画风 → t2v 媒介守护句（P0-6：H3 文生偏真人实拍，动漫项目必须首句声明非实拍） */
const STYLE_GUARD: Record<string, string> = {
  动漫风: 'A 2D hand-drawn anime animation',
  '3D 卡通': 'A 3D cartoon animation render',
  写实: 'A cinematic live-action style footage',
  国漫: 'A 2D Chinese donghua animation',
  水墨: 'A traditional Chinese ink-wash animation',
};

export function styleGuardOf(style: string): string {
  return STYLE_GUARD[style] ?? 'A 2D animation';
}

/** 声音正向化：空默认值禁否定式（no music 会渲染出音乐）；用户原文透传 */
const DEFAULT_AUDIO = 'ambient sound and action sound only: environment tone, footsteps, cloth movement and props';

/** 景别 → 官方英文景别词（shotSize 首句用） */
const SHOT_SIZE_EN: Record<string, string> = {
  远景: 'extreme wide',
  全景: 'wide',
  中景: 'medium',
  近景: 'medium close-up',
  特写: 'close-up',
};


/** 对白分句/说话人拆分（drama-skills 协议）：dialog 用「；」分句、speaker 用「、」分名一一配对。
 *  句数多于名字时多余句子归最后一名；名字多于句子时多余说话人闭嘴。 */
function splitDialogSpeakers(dialog: string, speaker: string): Array<{ name: string; line: string }> {
  const lines = dialog.split('；').map((s) => s.trim()).filter(Boolean);
  const names = speaker.split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  return lines.map((line, i) => ({
    line,
    name: names[Math.min(i, names.length - 1)] ?? '',
  }));
}

/** 秒 → 官方 MM:SS.mmm 时刻（时间推进用，如 00:02.000） */
const mmss = (v: number): string => {
  const m = Math.floor(v / 60);
  const s = v - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
};

/**
 * 四帧时间轴分段：durationSec 均分四段，产出 [start, end] 对齐 gridParts 顺位。
 * 帧描述不足 4 段时只覆盖有描述的段（首段必含——它对应首帧）。
 */
export function frameTimeline(durationSec: number, partCount: number): Array<[number, number]> {
  const n = Math.max(1, Math.min(4, partCount));
  const step = durationSec / n;
  return Array.from({ length: n }, (_, i) => [
    Number((i * step).toFixed(1)),
    Number(((i + 1) * step).toFixed(1)),
  ]);
}

/**
 * 本地 H3 视频提示词 v4（官方指南全文逐条对齐，2026-11-20）。
 * v3 基础上：首行官方精确指令句 / integrated_multimodal_description 字段名 / [Shot 1] 叙事流
 * （首帧锚定→运镜三维度→MM:SS.mmm 时刻推进→到达尾帧）/ 对白并入叙事流。
 * v2/v3 保留：人物规格 + 锁面逐字 + (S1) 绑定 + 同框闭嘴 + 文字边界 + 正向声音。
 * 铁律不变：H3 对否定不敏感——除官方 no-clip 系字段外一律正向描述。
 */
export function buildLocalVideoPrompt(
  shot: Pick<DuanjuShot, 'gridParts' | 'actionStart' | 'actionEnd' | 'cameraMove' | 'staging' | 'dialog' | 'speaker' | 'onScreenText' | 'durationSec' | 'shotSize'>,
  chars: Pick<DuanjuCharacter, 'name' | 'profile' | 'lockPhrase'>[] & Array<{ identityMark?: string }> = [],
  opts: { hasLastFrame?: boolean; prevEndState?: string; textToVideo?: boolean; styleGuard?: string; sceneSpec?: string; voiceFixes?: readonly VoiceFix[] } = {},
): string {
  /** 台词进 <d> 前做读音修正（同音字替换 + 数字转汉字）；字幕/剧本里的原文不变 */
  const spoken = (t: string): string => applyVoiceFixes(t, opts.voiceFixes);
  const duration = shot.durationSec ?? 5;
  // 微表情转译（guardrails）：裸情绪词在进提示词前收敛为可见肌肉/视线描述——转译是兜底，机检仍提示创作者改写
  const parts = (shot.gridParts.length > 0 ? shot.gridParts : [`${shot.actionStart} → ${shot.actionEnd}`]).map(applyEmotionGuardrails);
  const tl = frameTimeline(duration, parts.length);
  const lines: string[] = [];

  // t2v 画风守护（官方：T2VA 无对齐指令、直接进核心字段——守护句作全文第一行）
  if (opts.textToVideo && opts.styleGuard) {
    lines.push(`${opts.styleGuard} throughout.`);
  }
  // v4 首行对齐指令（官方精确句式）：i2v 锚首帧 / flf2v 首尾双锚（时刻两位小数）
  lines.push(
    opts.hasLastFrame
      ? `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${duration.toFixed(2)}-second mark of the target video.`
      : `For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.`,
  );
  // 跨镜衔接：上一镜段末状态（谁+在哪+姿态+道具）——显式承接且不被无故改变（2026-12-08「伤不延续」解法）
  if (opts.prevEndState?.trim()) {
    lines.push(`[Continuity] ${STATE_CARRY_LINE(opts.prevEndState.trim())}`);
  }
  // 人物规格 + 锁面逐字（v3 保留）
  if (chars.length > 0) {
    lines.push(
      `[Character spec] ${chars.map((c) => `${c.name}（${c.profile}）`).join('；')} — appearance must stay identical to the reference frames throughout.`,
    );
    const locks = chars.map((c) => c.lockPhrase?.trim()).filter((v): v is string => !!v);
    if (locks.length > 0) lines.push(`[Continuity locks] ${locks.join('; ')} — keep every item verbatim in all frames.`);
  }

  // integrated_multimodal_description（官方核心字段）：[Shot 1] 叙事流
  // 结构＝首帧锚定 → 运镜（三维度自然句）→ 时刻推进（官方 MM:SS.mmm）→（flf2v）到达尾帧 → 对白
  const narrative: string[] = [];
  const sizeEn = SHOT_SIZE_EN[shot.shotSize ?? ''] ?? 'cinematic';
  narrative.push(
    `[Shot 1] ${sizeEn} shot opening exactly as <Picture 1> — the subjects' appearance, outfits, positions and the scene stay identical to the reference picture throughout.`,
  );
  narrative.push(`The camera ${quantifyCamera(sanitizeCameraMove(shot.cameraMove || '固定'))}${obliqueAngleOf(shot.shotSize ?? '')}${shot.staging ? `, ${shot.staging}` : ''}.`);
  const light = lightingLine(opts.sceneSpec, shot.staging);
  if (light) narrative.push(light);
  const isFight = FIGHT_RE.test(parts.join(' ') + (shot.actionStart ?? '') + (shot.actionEnd ?? ''));
  if (isFight) {
    // 武戏分级（2026-12-14 镜 1 实测 4/10 教训）：单人持械镜是戒备不是交战——
    // 全武戏规则（对手应对/冲击物理）会诱导模型凭空造对手对着空气砍。
    const soloFight = (chars?.length ?? 0) < 2;
    if (soloFight) {
      narrative.push(...fightSoloLines());
    } else {
      narrative.push(...fightNarrativeLines());
      const anchors = fighterAnchorLine(chars);
      if (anchors) narrative.push(anchors);
      narrative.push(...fightAxisAndCameraLines());
    }
  }
  parts.forEach((p, i) => {
    narrative.push(
      i === 0
        ? `At the start, ${p} — precisely matching the opening state.`
        : `At ${mmss(tl[i]![0])}, ${p}.`,
    );
  });
  if (opts.hasLastFrame) {
    narrative.push('The shot ends by arriving exactly at the pose, spacing and composition of <Picture 2>.');
  }
  // 对白（drama-skills 说话人协议）：dialog 分句、speaker 拆名一一配对；同名复用同一 (Sx) ID；
  // 每人 <d> 外交代画内口型与自然停顿；未说话的出场角色显式闭嘴（防口型误落）
  if (shot.dialog) {
    const pairs = splitDialogSpeakers(shot.dialog, shot.speaker?.trim() || chars[0]?.name || '');
    if (pairs.length > 0 && pairs.every((p) => p.name)) {
      const ids = new Map<string, string>();
      const idOf = (n: string): string => {
        if (!ids.has(n)) ids.set(n, `(S${ids.size + 1})`);
        return ids.get(n)!;
      };
      for (const p of pairs) {
        narrative.push(
          `${p.name} ${idOf(p.name)}, on-screen and visibly articulating the words, speaks after a brief natural pause from the opening state: <d>[Chinese] ${spoken(p.line)}</d>`,
        );
      }
      const silent = chars.map((c) => c.name).filter((n) => n && !ids.has(n));
      if (silent.length > 0) {
        narrative.push(`${silent.join(' and ')} ${silent.length > 1 ? 'stay' : 'stays'} silent, lips resting gently closed throughout.`);
      }
    } else {
      narrative.push(`<d>[Chinese] ${spoken(shot.dialog)}</d>`);
    }
  }
  lines.push(`integrated_multimodal_description: ${narrative.join(' ')}`);

  // 文字边界：正向声明只有画内文字例外（例外内容逐字）（v3 保留）
  const onScreen = shot.onScreenText?.trim();
  lines.push(
    onScreen
      ? `[Text] The only on-screen text is: "${onScreen}" — rendered exactly as written on its surface, and the rest of the frame is the clean picture itself.`
      : `[Text] The frame is the clean picture itself, showing only the scene and the people in it.`,
  );
  // 声音层（官方字段）：正向环境/动作声 + 显式无画内配乐（省略该字段 H3 会自行补乐）
  lines.push(`overall_soundscape: ${isFight ? FIGHT_SOUNDSCAPE : DEFAULT_AUDIO}.`);
  lines.push(`non_diegetic_music: N/A`);
  return lines.join('\n');
}

// ---------- 超长镜头拆段（2026-11-20 定稿：>8s 引擎确定性崩溃的绕行；F2 分镜图衔接方案） ----------

/** 单段安全上限：192 帧（8s）全过，277 帧（11s）三连崩引擎（12G 卡激活上限，实测数据） */
export const MAX_SEGMENT_SEC = 8;

export interface ShotSegment {
  /** 子镜头：时长/gridParts/起落势按段重写；台词按字数均衡分配到段（drama-skills 对白预算） */
  shot: Pick<DuanjuShot, 'gridParts' | 'actionStart' | 'actionEnd' | 'cameraMove' | 'staging' | 'dialog' | 'speaker' | 'onScreenText' | 'durationSec' | 'shotSize'>;
  /**
   * 本段首帧来源：
   * - 0..n = 第几张分镜帧（0-based，design-frame 策略）
   * - -1 = 用上一段实际视频的尾帧（tail-frame 策略；drama-skills VID-20 接力链双输入——
   *   执行层用 ffmpeg -sseof -0.1 从前段 mp4 抽末帧，不得用分镜帧冒充）
   */
  frameIdx: number;
}

export interface SplitOptions {
  /**
   * tail-frame（默认）：镜内拆段是同一连续动作被时长逼拆 = 接力链——段间用实际尾帧续接，视觉连续 100%；
   * design-frame：F2 分镜图方案——画质高、误差隔离，但有段间跳变，适合「重新起链」场景（换景别/正反打本来就要切）。
   */
  strategy?: 'tail-frame' | 'design-frame';
}

/**
 * 超长镜头拆段：durationSec > 8 按分镜帧均分成多段（最多 3 段，镜头上限 15s）。
 * 每段独立 i2v 生成 → 误差不跨段累积；终态为 flf2v 双帧锚定（段间共享设计帧）。
 */
export function splitShotSegments(
  shot: Pick<DuanjuShot, 'gridParts' | 'actionStart' | 'actionEnd' | 'cameraMove' | 'staging' | 'dialog' | 'speaker' | 'onScreenText' | 'durationSec' | 'shotSize' | 'frames'>,
  opts: SplitOptions = {},
): ShotSegment[] {
  const dur = shot.durationSec ?? 5;
  if (dur <= MAX_SEGMENT_SEC) return [{ shot, frameIdx: 0 }];
  const segCount = Math.min(3, Math.ceil(dur / MAX_SEGMENT_SEC));
  const parts = shot.gridParts.length > 0 ? shot.gridParts : [shot.actionStart, shot.actionEnd];
  const frameCount = Math.max(1, shot.frames?.length ?? 1);
  // 对白按字数均衡分句到段（drama-skills 对白预算：全部塞首段必超 4 字/秒容量——S9 教训）
  const pairs = splitDialogSpeakers(shot.dialog ?? '', shot.speaker ?? '');
  const totalChars = pairs.reduce((acc, p) => acc + p.line.length, 0);
  const segPairs: Array<Array<{ name: string; line: string }>> = Array.from({ length: segCount }, () => []);
  let bi = 0;
  let used = 0;
  for (const p of pairs) {
    segPairs[bi]!.push(p);
    used += p.line.length;
    if (bi < segCount - 1 && used >= (totalChars * (bi + 1)) / segCount) bi += 1;
  }
  return Array.from({ length: segCount }, (_, i) => {
    // 小数均分切片：4 格 3 段 → 1+2+1（整数 ceil 切片会产生空段）
    const per = parts.length / segCount;
    const segParts = parts.slice(Math.round(i * per), Math.round((i + 1) * per));
    const first = segParts[0] ?? shot.actionStart;
    const last = segParts[segParts.length - 1] ?? shot.actionEnd;
    const evenDur = Math.round(dur / segCount);
    const segDur = i === segCount - 1 ? Math.max(3, dur - evenDur * (segCount - 1)) : evenDur;
    return {
      shot: {
        ...shot,
        durationSec: segDur,
        gridParts: segParts,
        actionStart: first,
        actionEnd: last,
        dialog: segPairs[i]!.map((p) => p.line).join('；'),
        speaker: segPairs[i]!.map((p) => p.name).join('、'),
      },
      frameIdx: (opts.strategy ?? 'tail-frame') === 'design-frame' ? Math.min(i, frameCount - 1) : i === 0 ? 0 : -1,
    };
  });
}

// ---------- 即梦视频提示词（D8：镜头卡一键复制；快赢 4 同步 v2 精华——时间轴+尾帧路径） ----------

export function buildVideoPrompt(shot: DuanjuShot, project: DuanjuProject): string {
  const chars = shot.characterIds
    .map((cid) => project.characters.find((c) => c.id === cid))
    .filter((c): c is DuanjuCharacter => !!c)
    .map((c) => c.name);
  const scene = shot.sceneId ? project.scenes.find((s) => s.id === shot.sceneId) : undefined;
  const duration = shot.durationSec ?? 5;
  // 四帧时间轴（与本地 H3 v2 同构）：首帧起势→尾帧落势的路径分段，即梦同样吃结构化时间轴
  const parts = shot.gridParts.length > 0 ? shot.gridParts : [shot.actionStart, shot.actionEnd];
  const step = duration / parts.length;
  const timeline = parts
    .map((p, i) => `${(i * step).toFixed(1)}-${((i + 1) * step).toFixed(1)}秒：${p}${i === 0 ? '（精确复刻首帧画面）' : ''}${i === parts.length - 1 ? '（到达尾帧画面）' : ''}`)
    .join('\n');
  return [
    `一段连续的${duration}秒单镜头视频，按时间轴推进（参考图按顺序即时间顺序）`,
    `人物：${chars.join('、') || '（按图）'}——全程外貌与参考图完全一致；场景：${scene?.name ?? '按图'}`,
    `景别：${shot.shotSize}；运镜：${shot.cameraMove}；站位：${shot.staging}`,
    `动作时间轴：`,
    timeline,
    shot.dialog ? `对白：「${shot.dialog}」（口型同步）` : '无对白',
    `声音：只有环境音与动作声（脚步/衣料/环境基调）`,
    `画风：${project.style}，与参考图保持一致`,
  ].join('\n');
}
