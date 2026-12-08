/**
 * 分镜图 10 维度骨架（2026-12-08 调研落地：墨痕129「电影视觉预设·10维度画面拆解」）。
 *
 * 出处：出图差口气不在词量，在「导演做决定」——把 10 个维度逐项定死再拼装，
 * 而不是把想要的东西报菜名。本模块提供其中可**确定性生成**的维度行
 * （主体占比 / 材质质感 / 光源物理化 / 竖屏画幅），按画风与景别查表产出；
 * 依赖内容判断的维度（画面类型 / 构图遮挡 / 环境三层）由分镜系统提示词在生成侧约束。
 * 纪律：一次只改一个维度做对照实验；风格与内容是两条独立的轴。
 */
import type { DuanjuCharacter, DuanjuShot } from '@shared/duanju';

/** 维度④·主体占比：人占 1/2 还是 1/8 是两部片子——景别必须落到可执行的画面比例 */
const SUBJECT_SCALE: Record<string, string> = {
  远景: '人物高约占画面 1/8——环境是叙事主体，人物是空间中的一个小点',
  全景: '人物全身约占画面高度 1/3 到 1/2——人物与环境并重，位置关系交代清楚',
  中景: '人物约占画面高度 1/2 到 2/3——动作与姿态是主体，环境作氛围陪衬',
  近景: '胸部以上占画面主体——表情与手部细节清晰，背景大面积虚化',
  特写: '面部占画面主体，两眼完整入画、两侧留有余量，鼻梁落在竖直中线——只留极窄环境边缘，情绪与皮肤/眼睛材质被放大',
};

export function subjectScaleLine(shotSize: string): string {
  return SUBJECT_SCALE[shotSize] ?? '人物主体清晰，与环境比例符合该景别的常规取景';
}

/** 维度⑨·材质质感：写实风的材质行是「皮肤蜡感」教训的固化（拉普拉斯方差不能当指标，质感只能靠描写）。
 *  动漫侧按画风规范画材质，避免写实皮肤词与赛璐璐上色冲突。 */
export function materialLine(style: string): string {
  if (style === '写实') {
    return '【材质质感】真实材质分层：皮肤见自然纹理、毛孔与细小高光，头发成束有光泽层次，布料见织纹与垂坠褶皱，环境材质（墙面/金属/水面）有可触的磨损与反光细节。';
  }
  if (style === '3D 卡通') {
    return '【材质质感】皮克斯式柔和材质：皮肤平滑带次表面散射暖光，头发成束圆润有高光，布料褶皱柔软，金属与玻璃保留简洁高光形状。';
  }
  return '【材质质感】按画风规范画材质：发丝成束带光泽高光带，布料褶皱用简练肯定线条交代垂坠感，金属/水面/瓷器的反光形状清晰——线条与色块干净分明。';
}

/** 维度⑧·光源物理化（中文版，与 prompts-video 的 lightingLine 同表不同输出语言）：
 *  从场景/站位推断光源，写「物理来源 + 方向」；推断不出就不注入（不发明）。 */
const CN_LIGHT_SOURCES: Array<[RegExp, string]> = [
  [/月光|月色|冷月/, '唯一主光源是斜上方越墙落下的冷月光，偏冷约 7000K，物体边缘带银亮轮廓，背光面沉入墨蓝'],
  [/水晶|吊灯|宴会厅/, '唯一主光源是顶部水晶吊灯的暖光，玻璃与皮肤上有暖反光'],
  [/烛/, '唯一主光源是近处一支烛火，暖光摇曳、离人物近的一侧更亮'],
  [/霓虹/, '唯一主光源是窗外霓虹招牌反射光，画面一侧被单色染上'],
  [/荧光灯|灯管/, '唯一主光源是头顶白色荧光灯管，均匀发平、机构感'],
  [/屏幕|手机光/, '唯一主光源是手机屏幕冷光，贴脸照亮下半张脸'],
  [/窗|天光|白天/, '唯一主光源是窗棂透入的阴天散射光，从一侧进来、阴影柔和'],
  [/夜|晚|台灯|室内/, '唯一主光源是房间一侧的暖黄钨丝台灯，另一侧沉入青灰漫反射'],
];

export function cnLightLine(sceneSpec?: string, staging?: string): string | null {
  const text = `${sceneSpec ?? ''} ${staging ?? ''}`;
  const hit = CN_LIGHT_SOURCES.find(([re]) => re.test(text));
  return hit ? `【光源】${hit[1]}；受光面明亮、背光面沉入青灰，阴影沿边缘柔和过渡，阴影呈青灰或暗棕的环境漫反射色阶，脸部明暗层次分明。` : null;
}

/** 维度⑩·画幅（生图固定竖屏 9:16）：画幅是叙事不是滤镜——竖屏取景规则显式注入 */
export const ASPECT_FRAME_LINE =
  '【竖屏构图】主体放画面中上部，头顶留白、主体完整入画，关键道具与视线落点落在画面中带；全景时脚下留有地面。';

/** 时长闭合校验（2026-12-08 调研：时间戳加总必须严丝合缝，差一秒模型末尾硬凑废镜头）。
 *  targetSec 缺省时不比对总量，只查结构完整性（每镜有时长、单镜不越 15s 上限）。 */
export function validateEpisodeDuration(
  shots: Pick<DuanjuShot, 'index' | 'durationSec'>[],
  targetSec?: number,
): string[] {
  const issues: string[] = [];
  const missing = shots.filter((s) => s.durationSec === undefined);
  if (missing.length > 0) {
    issues.push(`S${missing.map((s) => s.index).join('、')} 未标时长——拆段与拼接依赖 durationSec，请补填`);
  }
  const total = shots.reduce((acc, s) => acc + (s.durationSec ?? 0), 0);
  if (targetSec !== undefined && targetSec > 0) {
    const diff = total - targetSec;
    if (Math.abs(diff) > Math.max(2, targetSec * 0.1)) {
      issues.push(`全集镜头时长合计 ${total}s，与目标 ${targetSec}s 相差 ${Math.abs(diff)}s——时长闭合差一秒，模型就会在末尾硬凑废镜头`);
    }
  }
  return issues;
}

/** 多角色区分度自检（2026-12-08 调研：角色记不住不靠换衣服，靠底层参数不同——防全员网红模板脸）。
 *  轻量机检：①档案完全无脸型/发型/眼神/气场特征的角色提示补写；②两两档案特征句完全相同提示区分。
 *  纯规则零成本；返回人话警告（空 = 通过）。 */
export function validateCharacterDistinctness(chars: Pick<DuanjuCharacter, 'name' | 'profile'>[]): string[] {
  const issues: string[] = [];
  const TRAIT = /脸|眼|眉|发|瞳|气质|气场|身形|体型|高|瘦|胖|痣|疤/;
  for (const c of chars) {
    if (c.name?.trim() && c.profile?.trim() && !TRAIT.test(c.profile)) {
      issues.push(`「${c.name}」档案无外貌特征（脸型/眼神/体型）——生图只能靠模型默认，易出网红模板脸`);
    }
  }
  for (let i = 0; i < chars.length; i++) {
    for (let j = i + 1; j < chars.length; j++) {
      const a = chars[i]!.profile?.trim();
      const b = chars[j]!.profile?.trim();
      if (a && b && a.length > 10 && a === b) {
        issues.push(`「${chars[i]!.name}」与「${chars[j]!.name}」档案完全相同——底层参数（脸型/眼神/气场）必须拉开观众才分得清`);
      }
    }
  }
  return issues;
}
