/**
 * 分镜环节 · 单帧生图 prompt 与人物一致性辅助行（从 prompts-storyboard.ts 拆出）
 * buildFramePrompt：单帧生成 / 重 roll 的 prompt v2（普通模式 + 参考通道 refMode 的 duo/tri/ref 三档）；
 * 辅助行：景别→构图映射、按集生效状态、道具锚点、固定识别点、易漂项转正向、表情行。
 */
import type { DuanjuCharacter, DuanjuProject, DuanjuShot } from '@shared/duanju';
import { qualityLine, stylePrefix, styleLock } from '../prompts-image';
import { applyEmotionGuardrails } from '../prompts-video-guardrails';
import { ASPECT_FRAME_LINE, cnLightLine, materialLine, subjectScaleLine } from '../prompts-dimensions';

const DEFAULT_PARTS = ['起手动作', '动作进行', '高潮瞬间', '收势定格'];

/** 景别 → 构图指令映射：把抽象景别词翻译成模型可执行的画面构成（详细版 prompt 的核心增量） */
const SHOT_COMPOSITION: Record<string, string> = {
  全景: '全身入画，环境占画面主体，人物与空间的位置关系清晰',
  中景: '膝盖以上入画，人物动作与姿态为画面主体，环境作氛围陪衬',
  近景: '胸部以上入画，人物表情与手部细节清晰',
  特写: '面部或关键局部充满画面，情绪与材质细节放大',
};

/** 角色在指定集生效中的状态清单（P2-11：fromEpisode 缺省=全程；按集过滤注入） */
export function activeStates(
  char: Pick<DuanjuCharacter, 'states'>,
  episodeIndex: number,
): string[] {
  return (char.states ?? [])
    .filter((s) => s.fromEpisode === undefined || s.fromEpisode <= episodeIndex)
    .map((s) => s.note);
}

/** 镜头关联道具的「名（spec）」注入行（P2-12：文字锚点保跨镜道具一致） */
export function propAnchorLine(shot: Pick<DuanjuShot, 'propIds'>, project: DuanjuProject): string {
  const props = (shot.propIds ?? [])
    .map((pid) => project.props?.find((p) => p.id === pid))
    .filter((p): p is NonNullable<typeof p> => !!p);
  if (props.length === 0) return '';
  return `【关键道具】${props.map((p) => `${p.name}（${p.spec}）`).join('；')}——形制颜色材质与档案逐字一致，场景里的同类物件保持场景图原样。`;
}

/** 镜头集号（状态过滤用）：episodeId → index，找不到回退 1 */
export function episodeIndexOf(shot: Pick<DuanjuShot, 'episodeId'>, project: DuanjuProject): number {
  return project.episodes.find((e) => e.id === shot.episodeId)?.index ?? 1;
}

/** 朝向与视线（drama-skills 关键帧纪律：只写视线替代不了身体朝向；2026-11-17 仙侠剧 32 帧人物全朝镜头的修复） */
const FACING_LINE =
  '【朝向与视线】每名角色的身体朝向与视线落点按站位与本帧动作写清：对峙、交谈时身体朝向对方、视线落在对方身上或对方手上的物件上；本帧描述写了看向镜头时才直视镜头。';

/** 服装本色锚（2026-11-20 S7 服装漂移修复：多人镜服装被场景特效语义带偏——月白裙被「黑紫锁链」氛围染黑）。
 * 防御性正向表述：把「服装颜色与场景特效颜色相互独立」写成可执行指令。 */
const OUTFIT_ANCHOR =
  '服装的颜色、款式与配饰严格保持角色档案原样；服装本色与场景光效、特效颜色相互独立。';

/** 资产卡识别点行（2026-12-08 资产卡四栏）：固定识别点是校验同人的最小锚点，注入人物保持段 */
function identityMarkLine(chars: DuanjuCharacter[]): string {
  const marks = chars.filter((c) => c.identityMark?.trim()).map((c) => `${c.name}：${c.identityMark!.trim()}`);
  return marks.length > 0 ? ` 固定识别点（逐帧必须在位）：${marks.join('；')}。` : '';
}

const NEGATION_HEAD_RE = /^(不要|不得|不能|不可|禁止|禁写|避免|别|勿|严禁|无)/;

/** 易漂项转正向（H3-Image 无负向通道，否定词根会被画出来）：
 *  「不要全部盘发（应保留松挽半髻）」→「应保留松挽半髻」；纯否定且无「应…」的条目丢弃；本就正向的原样保留。 */
export function positiveTabooNotes(raw: string): string[] {
  const out: string[] = [];
  for (const seg of raw.split(/[；;]/).map((s) => s.trim()).filter(Boolean)) {
    const should = /[（(]\s*(应[^）)]+)[）)]/.exec(seg);
    if (should) out.push(should[1]!.trim());
    else if (!NEGATION_HEAD_RE.test(seg) && !/不要|不得|禁止|避免/.test(seg)) out.push(seg);
  }
  return out;
}

/** 资产卡易漂项行（2026-12-08 资产卡四栏）：该角色总被画歪的点，以正向「应画成…」逐字注入防复发 */
function tabooLine(chars: DuanjuCharacter[]): string {
  const tabs = chars
    .map((c) => ({ name: c.name, notes: positiveTabooNotes(c.tabooNotes?.trim() ?? '') }))
    .filter((t) => t.notes.length > 0)
    .map((t) => `${t.name}——${t.notes.join('；')}`);
  return tabs.length > 0 ? `【角色要点】${tabs.join('；')}` : '';
}

/** 表情行（IMG 10b：不写表情模型默认夸张）：优先取资产卡 expressionBank 首条，没有则用克制的肌肉动作默认句；
 *  desc 里出现的情绪词先转微表情，避免把结论词喂给模型。 */
export function expressionLine(chars: DuanjuCharacter[], desc: string): string {
  if (chars.length === 0) return '';
  // 本帧描述已写了面部肌肉/视线细节时，不再叠默认表情（两句冲突会让模型随机取一句）
  if (/眉|唇|嘴|眼|目光|视线|下颌|牙|眸|睫/.test(desc)) return '';
  const lines = chars.map((c) => {
    const bank = c.expressionBank?.find((e) => e.trim());
    const base = bank?.trim() ?? '双唇自然闭合、嘴角持平，眉头放松，目光落在视线落点上';
    return `${c.name}：${base}`;
  });
  return `【表情】${lines.join('；')}（幅度克制，按肌肉与视线细节呈现）`;
}

/** 单帧生图 prompt v2（2026-11-14 生图对比学习升级）：
 *  普通模式增「未完成瞬间 + 恰好 N 名 + 相邻帧机位微变化 + 光线继承 + 环境动态」；
 *  refMode 改动词式第一句（改图模型只听第一句）+ 逐项保留清单 + 手部细节句（工作流 2026.11.4 实测句式） */
export function buildFramePrompt(
  shot: DuanjuShot,
  frameIndex: number,
  project: DuanjuProject,
  opts: { refMode?: boolean; triRef?: boolean; duoRef?: { aName: string; bName: string }; hasScene?: boolean } = {},
): string {
  const chars = shot.characterIds
    .map((cid) => project.characters.find((c) => c.id === cid))
    .filter((c): c is DuanjuCharacter => !!c);
  const locks = chars.map((c) => c.lockPhrase?.trim()).filter((v): v is string => !!v);
  const epIdx = episodeIndexOf(shot, project);
  const stateLine = chars
    .flatMap((c) => activeStates(c, epIdx).map((n) => `${c.name}：${n}`))
    .join('；');
  const propLine = propAnchorLine(shot, project);
  const scene = shot.sceneId ? project.scenes.find((s) => s.id === shot.sceneId) : undefined;
  const parts = shot.gridParts?.length ? shot.gridParts : DEFAULT_PARTS;
  const rawDesc = parts[frameIndex - 1] ?? `第 ${frameIndex} 帧画面`;
  const desc = applyEmotionGuardrails(rawDesc);
  const exprLine = expressionLine(chars, rawDesc);
  const composition = SHOT_COMPOSITION[shot.shotSize] ?? `${shot.shotSize}景别，人物主体清晰`;
  const exactN = chars.length > 0 ? `画面中恰好出现 ${chars.length} 名角色，每名角色只出现一次。` : '';
  const outfitLine = chars
    .filter((c) => c.currentOutfit)
    .map((c) => `${c.name}身穿${c.currentOutfit}`)
    .join('；');
  const sig = project.visualSignature?.trim() ? `\n${project.visualSignature.trim()}` : '';
  // 参考通道（2511）：第一句=动词式改动指令（构图/场景），保留清单降为分条段。
  // 档位：duoRef 双人（图1=A特写/图2=B特写/图3=场景）；triRef 三参考（图1=特写脸/图2=正面全身/图3=场景）；ref 双参考（图1=特写/图2=场景）
  if (opts.refMode) {
    const duo = opts.duoRef;
    // 参考槽位只绑得住前几位角色：双人档 2 位，其余档 1 位；超出的按文字描述，不在人物保持里点名
    const boundCount = duo ? 2 : 1;
    const boundNames = chars.slice(0, boundCount).map((c) => c.name).join('、');
    const unbound = chars.slice(boundCount);
    const bodyImg = '图2';
    // 文图数量必须一致：没有场景参考图时不写「图N 是场景」，改指向下方【场景】文字描述
    const hasScene = opts.hasScene !== false;
    const sceneImg = hasScene ? (opts.triRef || duo ? '图3' : '图2') : '';
    const sceneWhere = hasScene ? `${sceneImg}的场景` : '下方【场景】描述的场景';
    return [
      chars.length > 0
        ? duo
          ? `图1是${duo.aName}的人物参考，图2是${duo.bName}的人物参考，${hasScene ? `${sceneImg}是场景。` : ''}生成一张全新的画面：${chars.map((c) => c.name).join('、')}同框互动，按新机位重新取景构图。`
          : opts.triRef
            ? `把图1（脸部参考）与${bodyImg}（正面全身）中的${boundNames}放进${sceneWhere}里，按新机位重新取景构图，生成一张全新的画面：`
            : `把图1中的${boundNames}放进${sceneWhere}里，按新机位重新取景构图，生成一张全新的画面：`
        : hasScene
          ? `参照${sceneImg}的场景环境重新构图，生成一张全新的画面：`
          : '按下方【场景】描述的环境重新构图，生成一张全新的画面：',
      chars.length > 0
        ? '【参考图用法】参考图只提供人物的长相、发型与服装；画面是一个完整场景，人物按本帧动作与站位呈现。'
        : '',
      styleLock(project.style),
      `【画面内容】${desc}——只画这一个动作瞬间。`,
      exprLine,
      chars.length > 0
        ? duo
          ? `【人物保持】${duo.aName}的长相五官与发型严格依图1、${duo.bName}的长相五官与发型严格依图2，两人的体型服装与身姿完全一致，一项都不改。${OUTFIT_ANCHOR}${identityMarkLine(chars)}${exactN}${outfitLine ? `\n【服装】${outfitLine}` : ''}`
          : `【人物保持】${boundNames}的长相五官与发型${opts.triRef ? '（严格依图1）' : ''}、体型服装与身姿${opts.triRef ? `（严格依${bodyImg}）` : ''}完全一致，一项都不改。${OUTFIT_ANCHOR}${identityMarkLine(chars)}${exactN}${outfitLine ? `\n【服装】${outfitLine}` : ''}`
        : '',
      unbound.length > 0
        ? `【无参考图的角色】${unbound.map((c) => `${c.name}（${c.profile}）`).join('；')}——没有参考图，只按这段文字画长相、发型与服装，逐项照写，每人只按各自的文字描述。`
        : '',
      tabooLine(chars),
      chars.length > 0 ? FACING_LINE : '',
      '【手部细节】每人恰好两条手臂、两只手，各手位置如本帧描述；双手与手指结构自然完整，袖口与手腕自然衔接。',
      propLine,
      locks.length > 0 ? `【连续性锁】${locks.join('; ')} —— 逐字保持，一项不改` : '',
      shot.onScreenText?.trim() ? `【画内文字】画面中逐字显示：「${shot.onScreenText.trim()}」——文字清晰可读，画面只有这一处文字` : '',
      stateLine ? `【当前状态】${stateLine}` : '',
      scene
        ? hasScene
          ? `【场景保持】空间布局、主光方向与色温、关键道具及其位置与${sceneImg}保持一致。`
          : `【场景】${scene.name}（${scene.spec}）——按此描述画出空间布局、主光方向与色温。`
        : '',
      `【机位指令】${composition}；${subjectScaleLine(shot.shotSize)}——取景角度按本机位指令重新确定。`,
      cnLightLine(scene?.spec, shot.staging) ?? '',
      materialLine(project.style),
      ASPECT_FRAME_LINE,
      `${stylePrefix(project.style)}，${shot.staging}。${qualityLine(project.style)}`,
    ]
      .filter(Boolean)
      .join('\n') + sig;
  }
  const charsLine = chars.length > 0
    ? `【出场人物】${chars.map((c) => `${c.name}（${c.profile}${c.currentOutfit ? `，身穿${c.currentOutfit}` : ''}）`).join('；')}——与同镜头其他帧同一人物形象完全一致。${OUTFIT_ANCHOR}${identityMarkLine(chars)}${exactN}`
    : '【纯场景】画面只有环境';
  return [
    `${stylePrefix(project.style)}，电影感单帧分镜图（同一镜头连续动作第 ${frameIndex}/4 帧）`,
    styleLock(project.style),
    `【画面主体】${desc}——只画这一个动作瞬间，画面停在「下一秒即将发生变化」的时刻${/转身|回身|转过头|出画/.test(desc) ? '；若动作为转身/出画，画转身进行到一半的侧身姿态（身体侧转 45-90 度）' : ''}`,
    exprLine,
    charsLine,
    tabooLine(chars),
    stateLine ? `【当前状态】${stateLine}` : '',
    scene ? `【场景与光线】${scene.name}（${scene.spec}）——按场景的光影基调与时间氛围渲染，人物与环境光交互自然` : '',
    `【镜头语言】${composition}（${shot.shotSize}）；${subjectScaleLine(shot.shotSize)}；人物位置：${shot.staging}；本帧机位相对相邻帧轻微变化（推进/偏移/景别收紧）`,
    locks.length > 0 ? `【连续性锁】${locks.join('; ')} —— 逐字保持，一项不改` : '',
    shot.onScreenText?.trim() ? `【画内文字】画面中${/手机|屏幕|聊天|短信/.test(shot.onScreenText) ? '的手机/电子屏幕' : '的实体表面'}逐字显示：「${shot.onScreenText.trim()}」——文字清晰可读，画面只有这一处文字` : '',
    '【环境动态】把场景中 1-2 个自然运动元素画进画面：风吹发丝与衣摆、水面波纹、雾气流动、光斑变化、雨丝、蒸汽。',
    propLine,
    cnLightLine(scene?.spec, shot.staging) ?? '【光线继承】主光方向、色温、明暗对比与同镜头其他帧保持一致。',
    materialLine(project.style),
    ASPECT_FRAME_LINE,
    qualityLine(project.style, '，构图稳定横平竖直'),
  ]
    .filter(Boolean)
    .join('\n') + sig;
}
