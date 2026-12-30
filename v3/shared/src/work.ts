/**
 * 作品模型（设计 §4.3）与小说设定
 *
 * NovelSettings 从旧站 src/types/novel.ts 全量移植（题材/哥妹人设/能力/关系/
 * 体系/势力/矛盾/基调/文风/章数/粘贴大纲），新增 authorNote/noteDepth（作者注释深度注入）。
 * Work 为内部格式：strict 严格校验。
 */
import {policySchema} from './manuscript/policy';
import { DEFAULT_TARGET_CHAPTER_WORDS } from './hooks/chapter-length';
export { DEFAULT_TARGET_CHAPTER_WORDS };
import { z } from 'zod';

// ---------- 旧站枚举（原样移植，中文字面量直接作值） ----------
export const GenreTypeSchema = z.enum([
  'chuanyue',
  'scifi',
  'moshi',
  'wuxian',
  'xuanhuan',
  'hunhe',
  'fanfic',
  'custom',
]);
export type GenreType = z.infer<typeof GenreTypeSchema>;

/**
 * 内容形态（用户需求 2026-11-24：番茄小短篇/红果短剧剧本/电影/电视剧剧本等——
 * 建书时选形态，形态决定体量目标、结构规范与格式指令，注入每次生成）。
 * 全部形态走 novel 续写链路：剧本形态的「章」= 集/幕，正文即剧本文本。
 */
export const FormatTypeSchema = z.enum([
  'default', // 不指定（默认网文长篇）
  'fanqie_short', // 番茄小短篇
  'novel_fanqie', // 番茄小说
  'novel_qidian', // 起点小说
  'script_hongguo', // 红果短剧剧本
  'script_movie', // 电影剧本
  'script_tv', // 电视剧剧本
]);
export type FormatType = z.infer<typeof FormatTypeSchema>;

export interface FormatPreset {
  label: string;
  /** 每章/每集目标字数（建书时自动填 targetChapterWords） */
  chapterWords: number;
  /** 章节/集数建议（建书时自动填 desiredChapterCount；0=连载不设限） */
  chapters: number;
  /** 结构规范（注入设定块：几幕/分集/章节节奏） */
  structureNote: string;
  /** 格式指令（注入要求块最高优先级区：正文形态与写法） */
  formatNote: string;
}

export const FORMAT_LABELS: Record<FormatType, string> = {
  default: '默认网文长篇',
  fanqie_short: '番茄小短篇',
  novel_fanqie: '番茄小说',
  novel_qidian: '起点小说',
  script_hongguo: '红果短剧剧本',
  script_movie: '电影剧本',
  script_tv: '电视剧剧本',
};

export const FORMAT_PRESETS: Partial<Record<FormatType, FormatPreset>> = {
  fanqie_short: {
    label: '番茄小短篇',
    chapterWords: 2000,
    chapters: 10,
    structureNote: '短篇完结体：全篇 8-12 章约 2 万字收束；前三章必须完成冲突建立与核心悬念；每章至少一个反转或钩子；结局闭环不留烂尾',
    formatNote:
      '番茄小短篇体：高密度快节奏——开篇前三段直入冲突；每 500 字左右一个信息增量或反转钩；' +
      '删除一切与主线无关的铺陈；情绪冲击优先于景物描写；完结章必须回收全部伏笔',
  },
  novel_fanqie: {
    label: '番茄小说',
    chapterWords: DEFAULT_TARGET_CHAPTER_WORDS,
    chapters: 0, // 连载不设限
    structureNote: '番茄连载体：单章自成一个小高潮；每 10 章一个大情节段落；黄金三章原则（前三章定生死）',
    formatNote:
      '番茄体：快节奏强钩子——开头承接上章，连载中留新钩，计划末章收束；对话占比高、句子短；' +
      '信息密度优先，删一切慢热铺垫；升级/打脸/收获等爽点节奏稳定供应',
  },
  novel_qidian: {
    label: '起点小说',
    chapterWords: DEFAULT_TARGET_CHAPTER_WORDS,
    chapters: 0,
    structureNote: '起点连载体：前三章完成世界观铺陈与主角金手指亮相；升级体系清晰、每个大情节段有明确成长',
    formatNote:
      '起点体：爽点前置、渐进化升级——主角每次行动都有目标与收获；铺垫扎实、世界观细节随剧情自然展开；' +
      '对话与叙述均衡；连载中章末留期待感但不必强反转，计划末章收束',
  },
  script_hongguo: {
    label: '红果短剧剧本',
    chapterWords: 500,
    chapters: 80,
    structureNote:
      '竖屏短剧集：每集一个独立小事件（约 1-2 分钟剧情），集末必留强钩子；全剧主线为「身份误会/逆袭打脸/情感拉扯」式连续反转；每 10 集一个大反转',
    formatNote:
      '竖屏短剧剧本格式：每集以场景标注开头（如「内景 - 客厅 - 夜」），正文为「动作描述 + 角色对白」交替；' +
      '对白口语化、短句、强冲突；每集结尾必须是悬念钩（新危机/真相反转/身份揭露）；不要小说式心理描写，一切通过动作与对白呈现',
  },
  script_movie: {
    label: '电影剧本',
    chapterWords: 3000,
    chapters: 10, // 三幕 10 个场景序列 ≈ 3 万字 ≈ 100 分钟
    structureNote:
      '电影三幕结构：第一幕建置（25%）、第二幕对抗（50%）、第三幕结局（25%）；每章=一个场景序列；中点必须有一次重大反转',
    formatNote:
      '标准电影剧本格式：每个场景以场景头开头（「内景/外景 - 地点 - 日/夜」），随后是动作描述（现在时、只写可见可闻）与角色对白；' +
      '不写小说式心理描写与镜头术语；每场戏必须推进剧情或揭示人物；全片一个核心戏剧问题贯穿',
  },
  script_tv: {
    label: '电视剧剧本',
    chapterWords: 8000,
    chapters: 12,
    structureNote:
      '电视剧分集结构：每章=一集（约 45 分钟剧情量），集内有 A 线（主线）+ B 线（副线）交替；集末双钩（主线悬念+情感悬念）；季终集收束当季主线',
    formatNote:
      '电视剧剧本格式：场景头 + 动作描述 + 对白；多线并行时以「场景转换」衔接；' +
      '对白占比高于电影（信息量大）；每集内部有完整小冲突弧，集与集之间主线递进',
  },
};

/** 形态 → 模板；default 返回 null（走默认网文长篇，不注入形态块） */
export function formatPresetOf(format: FormatType): FormatPreset | null {
  if (format === 'default') return null;
  return FORMAT_PRESETS[format] ?? null;
}

/** 同人衍生类型（用户需求 2026-11-22：软件理解「同人」——原著信息随书资料注入生成） */
export const FandomTypeSchema = z.enum([
  'continue', // 续写原作剧情
  'side_story', // 番外
  'au', // 平行世界/AU
  'oc_add', // 原创角色加入原作世界
  'other',
]);
export type FandomType = z.infer<typeof FandomTypeSchema>;
export const FANDOM_TYPE_LABELS: Record<FandomType, string> = {
  continue: '续写原作剧情',
  side_story: '番外',
  au: '平行世界/AU',
  oc_add: '原创角色加入原作',
  other: '其他',
};

export const BrotherPersonalitySchema = z.enum([
  '冷酷腹黑',
  '温柔强大',
  '痞帅不羁',
  '沉稳睿智',
  '偏执危险',
  '表面废物实则无敌',
  '孤傲清冷',
  '疯批危险',
]);
export type BrotherPersonality = z.infer<typeof BrotherPersonalitySchema>;

export const SisterPersonalitySchema = z.enum([
  '表面软萌实则腹黑',
  '天才型',
  '坚韧独立',
  '呆萌可爱',
  '冷静理智',
  '神秘未知身份',
  '外柔内刚',
  '看似普通实则惊艳',
]);
export type SisterPersonality = z.infer<typeof SisterPersonalitySchema>;

export const RelationTypeSchema = z.enum([
  '相互扶持共同成长型',
  '哥哥全力守护妹妹型',
  '妹妹反向救赎哥哥型',
  '各自成长后震撼重逢型',
  '表面互怼实则深厚羁绊型',
]);
export type RelationType = z.infer<typeof RelationTypeSchema>;

export const StoryToneSchema = z.enum([
  '热血爽文',
  '虐中带甜',
  '深度烧脑',
  '恐怖压抑',
  '温情治愈',
  '权谋博弈',
]);
export type StoryTone = z.infer<typeof StoryToneSchema>;

export const WritingStyleSchema = z.enum(['default', 'qidian', 'jjwxc', 'fanqie', 'custom']);
export type WritingStyle = z.infer<typeof WritingStyleSchema>;

/** 写作风格中文标签（书资料分区选择/预设 tag 匹配共用） */
export const WRITING_STYLE_LABELS: Record<WritingStyle, string> = {
  default: '经典网文',
  qidian: '起点·男频爽文',
  jjwxc: '晋江·言情细腻',
  fanqie: '番茄·快节奏',
  custom: '自定义',
};

// ---------- 小说设定（旧站 NovelSettings 全字段 + authorNote/noteDepth） ----------

/** chat 回复长度档位：short=150-300 字 / medium=400-900 字 / long=800-1500 字 */
export const ChatReplyLengthSchema = z.enum(['short', 'medium', 'long']);
export type ChatReplyLength = z.infer<typeof ChatReplyLengthSchema>;

/** 长度档位缺省值（缺省视为 medium） */
export const DEFAULT_CHAT_REPLY_LENGTH: ChatReplyLength = 'medium';

/** 各档位回复字数区间（单一事实源：兜底主提示词与组装后处理 hint 共用） */
export const CHAT_REPLY_LENGTH_RANGE: Record<ChatReplyLength, { min: number; max: number }> = {
  short: { min: 150, max: 300 },
  medium: { min: 400, max: 900 },
  long: { min: 800, max: 1500 },
};

export function initialChapterWords(format: FormatType): number {
  return formatPresetOf(format)?.chapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS;
}

/** 章节大纲条目（一键导入大纲，Word 实测反馈）：生成第 N 章时按 index 匹配注入本章要点 */
export const ChapterOutlineItemSchema = z.object({
  /** 章号（从 1 起） */
  index: z.number().int(),
  title: z.string(),
  /** 剧情要点 */
  plot: z.string(),
});
export type ChapterOutlineItem = z.infer<typeof ChapterOutlineItemSchema>;

/**
 * 分卷大纲条目（卷规划层，用户反馈：卷大纲与章细纲分开写别混为一谈）：
 * 卷 = 主线概述层（该卷起止事件与主线推进），章 = 逐章细纲层，两层分开存储与注入。
 * 生成第 N 章时按 startChapter 定位所属卷，把本卷主线注入提示词。
 */
export const VolumeOutlineItemSchema = z.object({
  /** 卷号（从 1 起） */
  index: z.number().int(),
  title: z.string(),
  /** 本卷主线概述（150-300 字：本卷起止事件与主线推进） */
  summary: z.string(),
  /** 本卷起始章号（定位章节归卷；首卷缺省视为第 1 章；缺省时由前卷 startChapter+chapterCount 推导） */
  startChapter: z.number().int().positive().optional(),
  /** 本卷章数（用户选择每卷几章；下一卷起始章 = 本卷起始 + 本卷章数；展示与归卷共用） */
  chapterCount: z.number().int().positive().optional(),
});
export type VolumeOutlineItem = z.infer<typeof VolumeOutlineItemSchema>;

export const NovelSettingsSchema = z.strictObject({
  genre: GenreTypeSchema,
  subGenre: z.string(),
  customGenre: z.string(),
  customSubGenre: z.string(),
  /** 背景备注 */
  backgroundNote: z.string(),
  brotherAge: z.number(),
  brotherPersonalities: z.array(BrotherPersonalitySchema),
  customBrotherPersonality: z.string(),
  brotherAbility: z.string(),
  sisterAge: z.number(),
  sisterPersonalities: z.array(SisterPersonalitySchema),
  customSisterPersonality: z.string(),
  sisterAbility: z.string(),
  relationType: RelationTypeSchema,
  customRelationType: z.string(),
  /** 力量体系 */
  powerSystem: z.string(),
  /** 势力划分 */
  factions: z.string(),
  /** 核心矛盾 */
  coreConflict: z.string(),
  storyTones: z.array(StoryToneSchema),
  customStoryTone: z.string(),
  writingStyle: WritingStyleSchema,
  customWritingStyle: z.string(),
  desiredChapterCount: z.number().int().positive(),
  outlineChapterCount: z.number().int().positive(),
  /** 粘贴的大纲原文 */
  pastedOutline: z.string(),
  /** 旧站迁移专用（Task 31）：原 worldBuilding.content 原文保留；仅迁移写入，新建作品不产生 */
  legacyWorldBuilding: z.string().optional(),
  /** 作者注释：按 noteDepth 深度注入（酒馆 Author's Note 对齐） */
  authorNote: z.string(),
  /** 作者注释注入深度（倒数第 N 条消息处），酒馆默认 4 */
  noteDepth: z.number().int().nonnegative(),
  /** 作品级变量（{{getvar}}/{{setvar}} 作用域，设计 §5.1③）；缺省视为空表 */
  variables: z.record(z.string(), z.string()).optional(),
  /** 快速指令（C 工作台侧栏一键复填的常用指令，作品级）；缺省视为空表 */
  quickDirectives: z.array(z.string()).optional(),
  /** 滚动摘要（防失忆）：前文超出上下文预算的部分被 LLM 压缩后的摘要文本，装配时注入 */
  rollingSummary: z.string().optional(),
  /** 已摘要覆盖的消息条数（增量摘要游标：历史超过此数才需要再次摘要） */
  summaryUpTo: z.number().int().nonnegative().optional(),
  /** chat 模式回复长度档位（短/中/长，缺省视为 medium）；novel 模式不消费此字段 */
  chatReplyLength: ChatReplyLengthSchema.optional(),
  /** 小说标准章目标 4000 字，明确设置的其他目标继续生效。 */
  targetChapterWords: z.number().int().positive().optional(),
  /** 文风画像（文风复刻）：参考文字提炼的纯写法指令，非空时以最高优先级注入设定块 */
  styleGuide: z.string().optional(),
  /** 章节大纲（一键导入大纲）：生成第 N 章时按 index 匹配把本章要点追加进指令；缺省视为无 */
  chapterOutlines: z.array(ChapterOutlineItemSchema).optional(),
  /** 按风格挂载的预设 id 列表（用户需求：通用预设常驻+风格预设按需；组装时叠加进主预设栈；
   *  风格变化后在资料分区勾选并经用户确认写入） */
  stylePresetIds: z.array(z.string()).optional(),
  /** 同人创作三字段（用户需求 2026-11-22：软件理解「同人」——原著信息随设定块注入每次生成；
   *  原著详细设定建议录入世界书/角色卡，扫描注入走既有通道） */
  fandomSource: z.string().optional(), // 原著名称（如「某某小说/某影视」）
  fandomType: FandomTypeSchema.optional(), // 衍生类型
  fandomNotes: z.string().optional(), // 同人要点备注（CP/时间线/注意事项等）
  /** 主预设条目按书覆盖（prompt identifier → 是否启用；只存本书明确改动过的条目）——
   *  文风/情感基调/附加选项等分组条目每本书自己选，不改预设全局启停（分组识别见 preset-overrides） */
  presetPromptOverrides: z.record(z.string(), z.boolean()).optional(),
  /** 内容形态（用户需求 2026-11-24：番茄小短篇/红果短剧剧本/电影/电视剧剧本等——
   *  建书时选形态，决定体量目标/结构规范/格式指令，注入每次生成；缺省=default 网文长篇） */
  format: FormatTypeSchema.optional(),
  /** 分卷大纲（卷规划层，与章细纲分层）：生成第 N 章时按 startChapter 定位所属卷注入本卷主线；缺省视为无 */
  volumeOutlines: z.array(VolumeOutlineItemSchema).optional(),
  /** 人物状态卡（自动记忆）：AI 每 N 章抽取的动态事实（位置/伤势/持有物/关系），随【作品设定】注入；作者可编辑=最终事实源 */
  pinnedState:z.string().optional(),
  writingPolicy:policySchema.optional(),
  memoryEveryChapter: z.boolean().optional(),
  characterState: z.string().optional(),
  /** 伏笔登记（自动抽取+人工维护）：plantedAt=埋设章号，resolved=已回收；未回收项注入上下文提醒 */
  foreshadows: z
    .array(
      z.object({
        id: z.string(),
        desc: z.string(),
        plantedAt: z.number().int(),
        dueAt: z.number().int().positive().optional(),
        resolved: z.boolean().optional(),
      }),
    )
    .optional(),
});
export type NovelSettings = z.infer<typeof NovelSettingsSchema>;

/** 新建作品的设定默认值（移植旧站 defaultSettings） */
export const defaultNovelSettings: NovelSettings = {
  genre: 'chuanyue',
  subGenre: '异世大陆',
  customGenre: '',
  customSubGenre: '',
  backgroundNote: '',
  brotherAge: 22,
  brotherPersonalities: [],
  customBrotherPersonality: '',
  brotherAbility: '',
  sisterAge: 18,
  sisterPersonalities: [],
  customSisterPersonality: '',
  sisterAbility: '',
  relationType: '相互扶持共同成长型',
  customRelationType: '',
  powerSystem: '',
  factions: '',
  coreConflict: '',
  storyTones: ['热血爽文'],
  customStoryTone: '',
  writingStyle: 'default',
  customWritingStyle: '',
  desiredChapterCount: 50,
  outlineChapterCount: 50,
  pastedOutline: '',
  authorNote: '',
  noteDepth: 4,
  targetChapterWords: DEFAULT_TARGET_CHAPTER_WORDS,
};

// ---------- 作品 ----------
/** duanju=短剧（共识 D2：第三种作品模式，创建后锁定；状态存 duanju/project.json，与消息流隔离） */
export const WorkModeSchema = z.enum(['novel', 'chat', 'duanju']);
export type WorkMode = z.infer<typeof WorkModeSchema>;

export const ViewPreferenceSchema = z.enum(['a', 'b', 'c']);
export type ViewPreference = z.infer<typeof ViewPreferenceSchema>;

/** 书架统计缓存（设计 §4.6）：work.json 内的计数，由消息写入方维护（Task 8） */
export const WorkStatsSchema = z.strictObject({
  /** 消息总条数 */
  messageCount: z.number().int().nonnegative(),
  /** 章节数（novel 模式：带 chapter 元数据的消息数） */
  chapterCount: z.number().int().nonnegative(),
  /** 正文总字数 */
  charCount: z.number().int().nonnegative(),
  /** 已上架章节数（chapter.publishedVersionId 非空；安卓 app 阅读书架判据，旧数据重算前缺省） */
  publishedChapterCount: z.number().int().nonnegative().optional(),
});
export type WorkStats = z.infer<typeof WorkStatsSchema>;

/**
 * 素材绑定记录（安卓 app Phase2，共识 D4 绑定三态）
 *
 * characterIds/worldbookIds/factionIds 保持「初始绑定」（全书生效）语义不变；
 * bindings 管理推进中的增量绑定：
 * - active + fromChapter=N：第 N 章及之后生效（N=1 等价初始绑定）
 * - pending：AI 检出待作者确认（确认 → active + 素材实体入库 + 归属本书）
 * 生成第 C 章时素材生效 = 初始绑定 ids ∪ bindings(active 且 fromChapter≤C)。
 */
export const AssetBindingSchema = z.strictObject({
  assetId: z.string().min(1),
  kind: z.enum(['character', 'worldbook', 'faction', 'item']),
  fromChapter: z.number().int().min(1),
  status: z.enum(['active', 'pending']),
  /** 来源备注（如「第3章首次出现（AI 检测）」） */
  note: z.string().optional(),
});
export type AssetBinding = z.infer<typeof AssetBindingSchema>;

import {verifiedSchema} from './manuscript/extraction/schema';
export const MemorySnapshotSchema = z.strictObject({
  candidates:z.array(verifiedSchema).max(8).optional(),
  rebuilt:z.boolean().optional(),
  chapter: z.number().int().positive(),
  fingerprint: z.string(),
  characterState: z.string(),
  event: z.string(),
  foreshadows: NovelSettingsSchema.shape.foreshadows,
});
export type MemorySnapshot = z.infer<typeof MemorySnapshotSchema>;

export const WorkSchema = z.strictObject({
  memoryHistory: z.array(MemorySnapshotSchema).max(32).optional(),
  id: z.string().min(1),
  /** 乐观版本号：每次写入 +1，PATCH 不匹配返回 409 */
  revision: z.number().int().nonnegative(),
  title: z.string(),
  /** 同一数据结构，语义不同：novel=作者指令驱动，chat=角色扮演 */
  mode: WorkModeSchema,
  /** 题材主题（6 套 + custom，驱动前端主题切换） */
  genre: z.string(),
  characterIds: z.array(z.string()),
  worldbookIds: z.array(z.string()),
  /** 势力介绍绑定（安卓 app Phase2；缺省=旧数据兼容空） */
  factionIds: z.array(z.string()).optional(),
  /** 物品道具绑定（初始绑定，全书生效；缺省=旧数据兼容空） */
  itemIds: z.array(z.string()).optional(),
  /** 增量绑定记录（三态：fromChapter 生效章 / pending 待确认；缺省=旧数据无增量绑定） */
  bindings: z.array(AssetBindingSchema).optional(),
  presetId: z.string(),
  regexScriptIds: z.array(z.string()),
  settings: NovelSettingsSchema,
  /** 允许角色卡覆盖预设（§4.4）：缺省视为 true（与酒馆默认一致） */
  allowCardOverride: z.boolean().optional(),
  /** 角色名 → TTS 声音路由 */
  voiceMap: z.record(z.string(), z.string()),
  /** 书架统计缓存：消息写入方维护（updateWorkStats），未写入前缺省 */
  stats: WorkStatsSchema.optional(),
  viewPreference: ViewPreferenceSchema.optional(),
  /** 书架分类标签（安卓 app Phase2；自定义自由文本，缺省=未分类） */
  shelfTag: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Work = z.infer<typeof WorkSchema>;
