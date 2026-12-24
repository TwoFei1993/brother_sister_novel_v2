/**
 * 分镜环节 · AI 拆镜头（从 prompts-storyboard.ts 拆出）
 * - STORYBOARD_SYSTEM：拆镜头系统提示词（导演四问、四格写法、对白预算、灯光/构图/空间层次规范）
 * - buildStoryboardMessages：按集组装拆镜头消息（梗概 + 角色/场景/道具清单 + 叙事机制锚 + 剧本原文）
 * - parseStoryboard：容错解析拆镜头输出，角色/场景/道具名 → id 映射，并回填每镜 gridPrompt
 */
import type { GenerateMessage } from '../../../../../api/llm';
import type { DuanjuCharacter, DuanjuProject, DuanjuProp, DuanjuScene, DuanjuShot } from '@shared/duanju';
import { extractJsonArray } from '../../json-extract';
import { buildGridPrompt } from './grid-prompt';

const STORYBOARD_SYSTEM = `你是短剧分镜师。把给定某集剧本拆成镜头清单。
只输出 JSON 数组，不要 markdown 代码块、不要解释。每项：
{"shotSize":"景别(远景/全景/中景/近景/特写)","cameraMove":"运镜(固定/推/拉/摇/移/跟)",
 "actionStart":"动作起点","actionEnd":"动作终点","staging":"人物站位",
 "dialog":"台词(无则空串)","speaker":"说话人角色名(dialog为空则空串)","onScreenText":"画内文字内容(手机屏幕/招牌/纸条等需逐字可读的文字,无则空串)",
 "scriptScene": 剧本场号(正整数),"durationSec": 预估时长秒(4-15整数),"sound":"声音要求(环境音/动作声/对白声)",
 "gridParts":["第1格画面","第2格画面","第3格画面","第4格画面"],
 "endState":"本镜最后一帧画面(谁+在哪+姿态+道具状态)",
 "hookType":"钩子类型(reveal揭示/reversal反转/callback回收/suspense悬念/chase追逐/visual-joke视觉笑点/tender情感/expression-beat表情节拍,纯过场留空串)",
 "characters":["出场角色名(须来自角色清单)"],"scene":"场景名(须来自场景清单,可空)","props":["关键道具名(须来自道具清单,信物/凶器/手机等跨镜道具,可空)"]}
要求：
0. 拆每场戏前先过「导演四问」（120 分镜手册）：① 这场戏要说什么——信息优先用全景/建立镜/过肩，情绪优先用近景/特写/眼神；② 节奏要多快——快戏用甩镜/快切/蒙太奇，慢戏用长镜头/缓推/叠化；③ 情绪靠什么传递——台词、表情、身体细节、环境光影选一个当主载体，全上等于全没有；④ 观众最后要记住什么——那就是这场戏的落幅镜头，前面所有镜头都在为它铺路。
1. durationSec 按镜头节奏估：动作密集镜头 5-8 秒、特写/反应镜头 4-5 秒、单镜不超过 15 秒；
   通常一集 6-12 镜头，逐场覆盖优先，允许增加镜头；重要角色同框不超过 3 人；动作起终点可视化（写具体动作而非心理描写）。
   每镜只对应一场，按原文顺序填 scriptScene（无场号按场1），不得遗漏最后一场或结尾悬念。
   台词按说话顺序逐字保留，不加人名和表演指令；逐字保留每个音效到 sound、画面文字到 onScreenText，无配音时交代环境音或静默。
2. 每镜一个核心动作；动作描述按时序写：当前状态→动作发生→环境反应→动作结果；一句话只写一个变化。
   抽象情绪词（震惊/紧张/愤怒）必须换成可观察细节（瞳孔收缩/手指扣紧桌沿/下颌绷紧）；禁写「和之前一样」类元话语。
   打斗/武打镜专项（社区实战纪律）：格与格之间写「动作过程」而非「动作结果」——写清攻击方动作、发力与身体协调
   （重心转移/肩髋旋转/跨步进身）、接触瞬间（武器相交点/拳脚落点）与受方反应（格挡/后退/失衡），一个接触动作写满一格；
   禁用「连斩数剑」「激烈交战」类概括词（模型画不出概括，只画得出单次接触）；
   高潮格可写慢动作冲击帧语言：碎片与尘土向外爆开、武器带运动模糊、受方被冲击逼退半步。
3. gridParts 四格为同一镜头连续动作的四个瞬间，每格只放一个核心动作；每格 40-80 字、写全四要素：
   谁（人物+表情情绪）｜在哪（环境与光线细节）｜做什么（具体动作与力势）｜画面感（构图与光影）——每格都要能直接当生图提示词用。
   每格停在「下一秒即将变化」的瞬间（将转身未转、手将落未落、话将出未出）——已完成的动作没有运动起点。
   转身/出画类动作：对应格画「转身进行到一半」的姿态（侧身 45-90 度、迈出一半），不画转身完成后的背面——视频模型对提示词里的转身方向不敏感，靠起始帧的朝向决定。
   入场/登场类动作（破门冲入、推门而入、飞身进场）：第 1 格必须画「入场前」的状态（人在门外/门前/空中，将入未入），
   禁止画「已冲入/已落地」的完成态——起始帧若已画人物在终点位置，视频又按台词要求生成入场动作，会生成第二个人物与起始帧人物叠加融合（实测 bug）。
4. 对白写完整句；speaker 必须是 characters 里的角色名——多角色镜视频生成靠它绑定口型与声线。
   多人分句对话的写法：dialog 用「；」分隔每句台词，speaker 用「、」按相同顺序列出每句的说话人（一句对应一个人名，同一角色可多次出现）。
   例：dialog「青玉符只挡一击；多谢师姐」配 speaker「沈青鸾、陆惊尘」——句一沈青鸾说、句二陆惊尘说。
   对白预算：中文台词约 4 字/秒，镜头前 2 秒是开口等待——台词字数超过 (durationSec-2)*4 必须拆镜或申请更长时长，不许硬塞。
   镜头切分优先落在：一句话说完、情绪完成、视线改变、人物关系变化明确处。
5. 同一场拆成多镜时共用一套空间逻辑：staging 以场景固定地标写方位（如「桌子左侧/门口/窗边」），
   相邻镜头保持同一轴线（人物左右关系与朝向不翻转）——A 在 B 左侧，则所有镜头里 A 都在 B 左侧。
   staging 要写到每个人：画面左/右 + 依托的固定物 + 身体朝向谁 + 视线落点（例：「陆惊尘在画面左、背靠青铜剑柱、身体朝向魏无痕、视线落在魏无痕抬起的手上」），
   不要只写「A、B 对立站位」。画面里有两人及以上时，gridParts 每格也要点出每个人的视线落点；除非剧情要求直视观众，人物不看镜头。
   框内装不下的人不写可见动作：要么升到全景，要么拆成反应镜。
   特效（剑气、法术、光效）每次出现都要写成可画出来的样子：形状 + 主色 + 副色 + 范围/持续（例：「青白剑光沿剑身炸开一掌宽，边缘一圈暗金火星，三步内尘土掀起」），
   不同镜头的特效形状与配色要有区别，不要整集只用同一种颜色；「光效炸裂」「气势磅礴」这类画不出来的词不写。
   发射物/攻击物（锁链、飞剑、暗器、气浪）必须写明发射源（谁的身体部位，或画面内已命名的锚点）与飞向的目标，
   禁止只写物体凭空出现（例：「两条黑紫锁链从右侧魏无痕掌中扑向中央沈青鸾」✓，而不是「锁链突然出现缠向沈青鸾」✗——来源不明的物体会被渲染到错误位置）。
6. endState 是跨镜衔接锚点：写下一镜可直接以此开场的定格画面，禁用「严格继承上一镜」套话。
7. onScreenText 只写画面内真实出现的文字（手机聊天、转账金额、招牌、纸条内容逐字抄录）；
   剧本提到「手机显示」「屏幕上写着」时必须提取，不凭空编造。
   **剧本标签透传（C2）**：剧本中出现 [画面文字]xxx[/画面文字] 标签时，xxx 逐字进 onScreenText；
   [SFX]xxx[/SFX]（音效标注）并入该镜 sound 字段（与对白声/环境音合并描述）；两标签不进动作描述与台词。
8. hookType 标注本镜的叙事钩子；每 3 个连续镜头至少 1 个 reveal/reversal/callback，首镜与末镜必带强钩子（完播率钩）。
9. 镜头与灯光规范（官方 skill：camera-specs-15rules + lighting-and-antifake，落进 gridParts 与 staging）：
   视角角度——中景/全景必须 30-60 度斜角拍（建前后遮挡与纵深，禁 90 度正侧面横拍的街机感），只有近景/特写允许 90 度侧拍；
   俯拍/仰拍要有叙事动机。景别阶梯——相邻镜头禁同景别+同机位；同一景别连续不超过 3 秒、同一运镜连续不超过 2 秒；
   高潮前一格插极微距特写（指尖发力/眼神收缩，浅景深虚化背景）。运镜必须有叙事动机，不发明没有依据的环境变化。
   灯光三要素（每镜 gridParts 至少一处点明）——
   ① 光源物理来源：窗棂天光/水晶吊灯/暖黄钨丝灯/烛火/白色荧光灯管/霓虹反射/手机屏幕光（禁无来源的情绪假光与无来源棚拍白光）；
   ② 光的方向：主光从哪个方向来、落在什么表面（湿润地面反光/金属高光/边缘光勾轮廓），全画面只有一个主光方向；
   ③ 阴影：呈青灰或暗棕的环境漫反射色阶，禁死黑与全脸漂浮发白。
   日景防冷光：白天场景禁「冷白光/冰冷蓝光」——要冷清肃杀氛围就转译成「低饱和度影调、青灰色自然漫射阴影、
   背光面与高光面明暗阶梯、逆光边缘光勾轮廓」；夜景室内的冷白荧光灯管是合法物理光源（写明灯管即可）。
   竖屏 9:16 构图：主体放画面中上部、头顶留空、关键道具落在画面中带。
10. 空间层次与遮挡（导演视角）：画面切三层写信息——前景给质感和遮挡（一根廊柱/门框/肩头虚化压在画面前，
    制造「有人在看」的现场感），中景放主体和动作，背景交代时间和地点；三层都有东西画面才厚。
    真实空间里东西互相遮挡：允许前景物挡住角色一小部分身体，不写「人物完整无遮挡地立在中央」的棚拍式构图。
    材质细节随手写：每格至少带一个可触材质词（织纹/锈迹/水渍/浮尘/釉面），材质决定画面重量。
好例子（同镜头第 2 格，照这个具体程度写）：
"李薇在昏黄路灯下的湿滑巷口猛地转身，风衣下摆甩起水珠；她眉头紧锁张嘴嘶吼，握手机的手指节泛白；逆光剪影，霓虹在湿地面映出冷蓝反光。"`;


export function buildStoryboardMessages(
  episodeSynopsis: string,
  scriptText: string,
  characters: DuanjuCharacter[],
  scenes: DuanjuScene[],
  props?: Array<Pick<DuanjuProp, 'name' | 'spec'>>,
  /** T8 叙事机制锚（本集选定的机制 title+summary，≤2）——拆镜头时作为叙事纪律注入 */
  mechanisms?: Array<{ title: string; summary: string }>,
): GenerateMessage[] {
  // 资产卡表情清单随角色注入：情绪反应格优先从该角色的表情清单选短句（不现编——现编必漂）
  const charList = characters
    .map((c) => {
      const bank = (c.expressionBank ?? []).filter(Boolean);
      return `- ${c.name}：${c.profile}${bank.length > 0 ? `\n  表情清单（写情绪反应格优先从中选）：${bank.join('／')}` : ''}`;
    })
    .join('\n') || '（无角色，按剧本人名）';
  const sceneList = scenes.map((s) => `- ${s.name}：${s.spec}`).join('\n') || '（无场景清单，按剧本场景自由命名）';
  const propList = (props ?? []).map((p) => `- ${p.name}：${p.spec}`).join('\n') || '（无道具清单）';
  const mechLines = (mechanisms ?? []).map((m) => `◆ ${m.title}：${m.summary}`).join('\n');
  const mechBlock = mechLines
    ? `\n\n本集叙事机制锚（拆镜头时把该机制的节拍感落实到镜头序列的起承转合，取机制骨架不逐字照搬）：\n${mechLines}`
    : '';
  return [
    { role: 'system', content: STORYBOARD_SYSTEM },
    {
      role: 'user',
      content: `本集梗概：${episodeSynopsis}\n\n角色清单：\n${charList}\n\n场景清单：\n${sceneList}\n\n道具清单：\n${propList}${mechBlock}\n\n剧本原文：\n${scriptText}`,
    },
  ];
}

interface RawShot {
  scriptScene?: unknown;
  shotSize?: unknown;
  cameraMove?: unknown;
  durationSec?: unknown;
  actionStart?: unknown;
  actionEnd?: unknown;
  staging?: unknown;
  dialog?: unknown;
  sound?: unknown;
  gridParts?: unknown;
  endState?: unknown;
  speaker?: unknown;
  onScreenText?: unknown;
  hookType?: unknown;
  characters?: unknown;
  scene?: unknown;
  props?: unknown;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 解析拆镜头输出，未匹配的名称随草稿保留，禁止无声丢弃。 */
export function parseStoryboard(
  raw: string,
  episodeId: string,
  project: DuanjuProject,
): DuanjuShot[] {
  const arr = extractJsonArray(raw);
  if (!arr) return [];
  if (arr.some(x => !x || typeof x !== 'object' || Array.isArray(x) || !Object.keys(x).length)) return [];
  const base = Date.now();
  return arr
    .filter((x): x is RawShot => typeof x === 'object' && x !== null)
    .map((x, i): DuanjuShot => {
      const names = Array.isArray(x.characters)
        ? x.characters.filter((n): n is string => typeof n === 'string').map(n => n.trim()).filter(Boolean)
        : [];
      const characterIds: string[] = [];
      const unresolvedCharacters: string[] = [];
      for (const name of new Set(names)) {
        const matches = project.characters.filter(c => c.name.trim() === name);
        if (matches.length === 1) characterIds.push(matches[0]!.id);
        else unresolvedCharacters.push(name);
      }
      const sceneName = str(x.scene).trim();
      const matches = project.scenes.filter(s => s.name.trim() === sceneName);
      const scene = sceneName && matches.length === 1 ? matches[0] : undefined;
      const propNames = Array.isArray(x.props)
        ? x.props.filter((n): n is string => typeof n === 'string')
        : [];
      const propIds = propNames
        .map((n) => project.props?.find((p) => p.name === n)?.id)
        .filter((v): v is string => !!v);
      const parts = Array.isArray(x.gridParts)
        ? x.gridParts.filter((p): p is string => typeof p === 'string').slice(0, 4)
        : [];
      return {
        id: `shot-${base}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        episodeId,
        index: i + 1,
        shotSize: str(x.shotSize) || '中景',
        cameraMove: str(x.cameraMove) || '固定',
        durationSec: typeof x.durationSec === 'number' && x.durationSec >= 1 && x.durationSec <= 120 ? Math.round(x.durationSec) : undefined,
        actionStart: str(x.actionStart),
        actionEnd: str(x.actionEnd),
        staging: str(x.staging),
        dialog: str(x.dialog),
        sound: str(x.sound).trim() || undefined,
        scriptScene: typeof x.scriptScene === 'number' && Number.isSafeInteger(x.scriptScene) && x.scriptScene > 0
          ? x.scriptScene : undefined,
        unresolvedCharacters: unresolvedCharacters.length ? unresolvedCharacters : undefined,
        unresolvedScene: sceneName && !scene ? sceneName : undefined,
        speaker: str(x.speaker) || undefined,
        onScreenText: str(x.onScreenText) || undefined,
        gridParts: parts,
        endState: str(x.endState) || undefined,
        hookType: str(x.hookType) || undefined,
        gridPrompt: '',
        frames: [],
        characterIds,
        propIds,
        sceneId: scene?.id ?? null,
        updatedAt: base,
      };
    })
    .map((shot) => ({ ...shot, gridPrompt: buildGridPrompt(shot, shot.gridParts, project) }));
}
