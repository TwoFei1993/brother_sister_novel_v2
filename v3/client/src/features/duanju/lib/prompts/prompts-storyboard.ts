/**
 * 分镜环节 prompt 库（共识 D7/D8 / 资料第 5-6 课；A3/A4 升级 2026-11-14）
 *
 * - buildStoryboardMessages：AI 按集拆镜头（输出 Shot[] JSON，含四格画面描述 + 段末状态）
 * - parseStoryboard：容错解析 + 角色/场景名 → id 映射
 * - validateStoryboardIssues：拆镜头结果机检（时长带宽/否定式/字数——纯规则零成本）
 * - buildGridPrompt：四宫格生图 prompt 组装器（外观锚点∪场景∪画风∪四格）
 * 视频提示词在 prompts-video.ts（即梦版 + 本地 H3 v2）
 */
import type { GenerateMessage } from '../../../../api/llm';
import type { DuanjuCharacter, DuanjuProject, DuanjuProp, DuanjuScene, DuanjuShot } from '@shared/duanju';
import { qualityLine, stylePrefix, styleLock } from './prompts-image';
import { applyEmotionGuardrails, BARE_EMOTION_RE, DANGEROUS_CAMERA } from './prompts-video-guardrails';
import { ASPECT_FRAME_LINE, cnLightLine, materialLine, subjectScaleLine } from './prompts-dimensions';
import { extractJsonArray } from '../json-extract';

// ---------- AI 拆镜头 ----------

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

/**
 * 拆镜头结果机检（A4，参照 H3 官方 H1-H12 的可自动化子集）。
 * 纯规则零成本；返回人话警告列表（空 = 通过）。不阻塞写入——供 UI 提示与调试。
 */
export function validateStoryboardIssues(shots: DuanjuShot[]): string[] {
  const issues: string[] = [];
  shots.forEach((s, i) => {
    const tag = `S${s.index ?? i + 1}`;
    if (s.durationSec !== undefined && (s.durationSec < 4 || s.durationSec > 15)) {
      issues.push(`${tag} 时长 ${s.durationSec}s 超出 4-15s 建议带宽（单镜超 15s 生成慢且易漂）`);
    }
    (s.gridParts ?? []).forEach((p, j) => {
      const len = p.length;
      if (len > 0 && (len < 20 || len > 120)) issues.push(`${tag} 第 ${j + 1} 格 ${len} 字，超出 20-120 字带宽`);
      // 段内切镜（快切单元口径：≤124 帧的单元至多 1 个切点、2 镜）：单格内出现 2 个以上切点才提示
      const cuts = p.match(/切到|切至|镜头切|画面一转|切换到|镜头转到/g)?.length ?? 0;
      if (cuts >= 2) {
        issues.push(`${tag} 第 ${j + 1} 格含 ${cuts} 处切镜描述——快切单元至多 1 个切点（2 镜），更多切点会急促且后半段脸漂，请拆成独立镜头`);
      }
      // 不可执行微计量（反例 F）：厘米/毫米/百分秒无法映射到画面尺度；角度（如「前倾 45 度」）属动力链+几何写法，放行
      if (/\d+(\.\d+)?\s*(厘米|公分|毫米)/.test(p) || /\d+\.\d+\s*秒/.test(p)) {
        issues.push(`${tag} 第 ${j + 1} 格含厘米/毫米/百分秒级微计量——模型无法执行，请改写为可见锚点间的相对位移与接触事实`);
      }
    });
    // 纯心理独白（反例 G）：全格心理词主导且无可见动作——模型会随机编造动作填空
    const PSY = /想起|意识到|回忆起|下定决心|心中|内心|暗想/;
    const ACT = /走|跑|站|坐|抬|放|推|拉|转|握|按|看|盯|转身|伸手|迈|停|举|挥|斩|刺|递|接|挡|躲|退|冲|逃|喊|说|开口/;
    const partsAll = s.gridParts ?? [];
    if (partsAll.length > 0 && partsAll.every((p) => PSY.test(p) && !ACT.test(p))) {
      issues.push(`${tag} 四格全是心理活动描述（无可见画面事件）——请落到可见目光、接触、位移或画外音时间线`);
    }
    // 跨镜衔接锚缺失（VID-20）：endState 是下一镜起点一致性的唯一权威
    if (!s.endState?.trim()) {
      issues.push(`${tag} 缺 endState——下一镜起点一致性与续接锚依赖它，请在镜头卡补「谁+在哪+姿态+道具状态」`);
    }
    // 对白预算（drama-skills P0-5）：H3 中文约 4.1 可发声字/秒，首帧模式开口延迟 1.3-2.4s 取 2s 中值
    const dialog = s.dialog ?? '';
    const speakable = dialog.replace(/[，。！？、…—\s,!?."'「」『』：""]+/g, '').length;
    if (speakable > 0 && s.durationSec !== undefined) {
      const capacity = Math.floor((s.durationSec - 2) * 4.1);
      if (capacity > 0 && speakable > capacity) {
        issues.push(`${tag} 台词 ${speakable} 字超出 ${s.durationSec}s 镜头容量（约 ${capacity} 字——开口等待 2s + 4字/秒），会赶词或尾句截断；建议拆镜、加时长或精简台词`);
      } else if (capacity <= 0) {
        issues.push(`${tag} 台词 ${speakable} 字但时长仅 ${s.durationSec}s（开口等待后无发声窗口）——必须加时长或拆镜`);
      }
    }
    if (dialog.trim() && !s.speaker) {
      issues.push(`${tag} 有台词但未标说话人——视频口型/声线绑定需要 speaker，请在镜头卡补填`);
    }
    // 裸情绪词（2026-12-08 调研）：情绪词是结论不是画面——引擎会兜底转译为微表情，但分镜仍应写可见细节
    const emotionHit = [s.actionStart ?? '', s.actionEnd ?? '', ...(s.gridParts ?? [])].find((t) => BARE_EMOTION_RE.test(t));
    if (emotionHit) {
      issues.push(`${tag} 含裸情绪词（如「${(emotionHit.match(BARE_EMOTION_RE) ?? [''])[0]}」）——请改写为可见肌肉/视线/呼吸细节（引擎会兜底转译，但源描述越具体生成越稳）`);
    }
    // H3 必崩运镜（官方 skill 禁用项）：360°环绕/剧烈震动/急速变焦必崩——机检提示，引擎侧另有收敛
    const camHit = DANGEROUS_CAMERA.find(([re]) => re.test(s.cameraMove ?? ''));
    if (camHit) {
      issues.push(`${tag} 运镜「${s.cameraMove}」是 H3 必崩项（360°环绕/剧烈震动/急速变焦）——已自动收敛为「${camHit[1]}」，建议在镜头卡直接改`);
    }
    // 时长缺失：拆段/估算/拼接全部依赖 durationSec
    if (s.durationSec === undefined) {
      issues.push(`${tag} 未标时长——请补填（4-15s 带宽）`);
    }
  });
  // 钩子密度自检（B1）：每 3 个连续镜头至少 1 个强钩子（reveal/reversal/callback），首末镜必带
  const STRONG = ['reveal', 'reversal', 'callback'];
  const hooks = shots.map((s) => s.hookType ?? '');
  for (let i = 0; i + 2 < hooks.length; i++) {
    if (!hooks.slice(i, i + 3).some((h) => STRONG.includes(h))) {
      issues.push(`S${shots[i + 2]?.index ?? i + 3} 前 3 镜无强钩子（reveal/reversal/callback）——完播率风险，建议补一个`);
      i += 2;
    }
  }
  if (hooks.length > 1) {
    if (!STRONG.includes(hooks[0]!)) issues.push('首镜未带强钩子——开场留人位，建议 reveal 或 reversal');
    if (!STRONG.includes(hooks.at(-1)!)) issues.push('末镜未带强钩子——建议 callback 回收或悬念钩下集');
  }
  return issues;
}

/** AI 输出的四格描述按 index 对应（parse 内部用） */
function findParts(arr: unknown[], shot: DuanjuShot): string[] {
  const idx = shot.index - 1;
  const raw = arr[idx] as RawShot | undefined;
  return Array.isArray(raw?.gridParts)
    ? raw.gridParts.filter((p): p is string => typeof p === 'string').slice(0, 4)
    : [];
}

// ---------- 四宫格 prompt 组装（D7：一张 2×2 整图） ----------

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

// ---------- 分帧 prompt（成本优化：单帧生成/重roll，修一格只花 1 张钱） ----------

const DEFAULT_PARTS = ['起手动作', '动作进行', '高潮瞬间', '收势定格'];

/** 景别 → 构图指令映射：把抽象景别词翻译成模型可执行的画面构成（详细版 prompt 的核心增量） */
const SHOT_COMPOSITION: Record<string, string> = {
  全景: '全身入画，环境占画面主体，人物与空间的位置关系清晰',
  中景: '膝盖以上入画，人物动作与姿态为画面主体，环境作氛围陪衬',
  近景: '胸部以上入画，人物表情与手部细节清晰',
  特写: '面部或关键局部充满画面，情绪与材质细节放大',
};

/**
 * 镜头定妆照路径：出场角色中第一个有主参考图的（与 server 端 subjectRef 逻辑一致）。
 * 有值时该镜头分帧走 Qwen-Image-Edit-2511 参考生图通道（跨帧角色一致）。
 */
export function frameRefImage(shot: DuanjuShot, project: DuanjuProject): string | undefined {
  for (const cid of shot.characterIds) {
    const c = project.characters.find((x) => x.id === cid);
    const img = c?.sheetImages.find((i) => i.id === c.refImageId);
    if (img) return img.path;
  }
  return undefined;
}

/** 镜头场景图路径：关联场景的最新一张图（注入 2511 的 image2——跨帧场景一致）。 */
export function frameSceneImage(shot: DuanjuShot, project: DuanjuProject): string | undefined {
  if (!shot.sceneId) return undefined;
  const scene = project.scenes.find((s) => s.id === shot.sceneId);
  const imgs = scene?.images ?? [];
  return imgs.length > 0 ? imgs[imgs.length - 1].path : undefined;
}

/** 正面全身单图路径（三参考档 image2——锁身体/服装）：归档时 prompt 带【正面全身】前缀标记。
 *  取**最新**的一张（重出设定图会追加新图；取最早的会一直用旧画风的图，脸与身体画风割裂）。 */
export function frameBodyRefImage(shot: DuanjuShot, project: DuanjuProject): string | undefined {
  for (const cid of shot.characterIds) {
    const c = project.characters.find((x) => x.id === cid);
    const bodies = c?.sheetImages.filter((i) => i.prompt.startsWith('【正面全身】')) ?? [];
    const img = bodies[bodies.length - 1];
    if (img) return img.path;
  }
  return undefined;
}

/** 角色主参考（refImageId 指向的特写单图） */
function charAnchorImage(c: DuanjuCharacter | undefined): string | undefined {
  if (!c) return undefined;
  return c.sheetImages.find((i) => i.id === c.refImageId)?.path;
}

/** 镜头朝向（整镜级，v2 后仅供机检/统计用；参考路由用 charFacing 逐角色判断） */
export function shotFacing(shot: Pick<DuanjuShot, 'staging' | 'gridParts'>): 'front' | 'side' | 'back' {
  const text = `${shot.staging ?? ''} ${(shot.gridParts ?? []).join(' ')}`;
  if (/背对|背影|背面|背身/.test(text)) return 'back';
  if (/侧面|侧身|侧脸|侧对/.test(text)) return 'side';
  return 'front';
}

/** 该朝向最新的全身单图（归档 prompt 前缀【正面全身】/【侧面全身】/【背面全身】；取最新防旧画风割裂）。
 *  精确匹配该朝向，缺图返回 undefined（回退策略由调用方决定）。 */
export function charPoseImage(c: DuanjuCharacter | undefined, facing: 'front' | 'side' | 'back'): string | undefined {
  if (!c) return undefined;
  const mark = facing === 'back' ? '【背面全身】' : facing === 'side' ? '【侧面全身】' : '【正面全身】';
  const pool = c.sheetImages.filter((i) => i.prompt.startsWith(mark));
  return pool[pool.length - 1]?.path;
}

/** 角色在本帧的可见面（2026-12-10 v2 对照评审修正：按角色逐个判，不按整镜——
 *  「夜叉背对」不代表燕赤霞也背对；背面参考用在正面出镜的角色上没有收益还丢脸部依据）。
 *  判法：站位按「；」分句、画面格按句，取含角色名的子句，在名字后 10 字窗口内找朝向词（就近归属，
 *  防止同段里别的角色的「背对」污染）；窗口无命中 → front。 */
export function charFacing(
  c: Pick<DuanjuCharacter, 'name'>,
  shot: Pick<DuanjuShot, 'staging' | 'gridParts'>,
): 'front' | 'side' | 'back' {
  const clauses = [...(shot.staging ?? '').split(/[；;]/), ...(shot.gridParts ?? [])].filter((s) => s.includes(c.name));
  for (const s of clauses) {
    const at = s.indexOf(c.name);
    const window = s.slice(at, at + c.name.length + 10);
    if (/背对|背影|背面|背身/.test(window)) return 'back';
    if (/侧面|侧身|侧脸|侧对/.test(window)) return 'side';
  }
  return 'front';
}

/** 参考路由 v3（2026-12-11 判定性 A/B 后定稿——夜叉真背影镜实测：背影主要由提示词决定，
 *  背面参考喂背对角色无害略有益；正面全身参考会让露脸主角的脸降级（美颜感、多出道具）。
 *  规则：近景/特写 → 锚点特写；角色背对镜头 → 背面全身（缺图回退锚点）；其余 → 锚点特写。 */
export function charRouteRef(
  c: DuanjuCharacter | undefined,
  shot: Pick<DuanjuShot, 'staging' | 'gridParts' | 'shotSize'>,
): string | undefined {
  const closeUp = shot.shotSize === '近景' || shot.shotSize === '特写';
  const anchor = charAnchorImage(c);
  if (closeUp) return anchor;
  const facing = c ? charFacing(c, shot) : 'front';
  if (facing === 'back') return charPoseImage(c, 'back') ?? anchor;
  return anchor;
}

export type FrameRefMode = 'duo' | 'tri' | 'ref';

export interface FrameRefPlan {
  /** image1 恒=主角色（或双人 A）定妆照特写 */
  refImagePath: string;
  /** image2：duo=B 角色特写 / tri=正面全身；ref 无 */
  secondRefPath?: string;
  /** 场景图：duo/tri 占 image3，ref 占 image2 */
  sceneRefPath?: string;
  mode: FrameRefMode;
  duo?: { aName: string; bName: string };
}

/**
 * 帧参考档位统一规划（调用点单点收口——替代散装 helper 组合判断）：
 * 双人（前两个出场角色都有参考）> 三参考（单人+有全身图）> 双参考（单人特写+场景）。
 * 2026-12-10 路由升级：近景/特写用锚点特写（脸主导），中远景按镜头朝向用正/侧/背全身图（衣服主导）。
 */
export function planFrameRefs(shot: DuanjuShot, project: DuanjuProject): FrameRefPlan | undefined {
  const chars = shot.characterIds
    .map((cid) => project.characters.find((c) => c.id === cid))
    .filter((c): c is DuanjuCharacter => !!c);
  const sceneRefPath = frameSceneImage(shot, project);
  const [a, b] = chars;
  const aImg = charRouteRef(a, shot);
  // 双人：两个角色都有可用参考——image1=A 路由参考、image2=B 路由参考（各自按景别/朝向）
  if (chars.length >= 2 && aImg && charRouteRef(b, shot)) {
    return {
      refImagePath: aImg,
      secondRefPath: charRouteRef(b, shot),
      sceneRefPath,
      mode: 'duo',
      duo: { aName: a!.name, bName: b!.name },
    };
  }
  if (aImg) {
    const body = frameBodyRefImage(shot, project);
    return {
      refImagePath: aImg,
      ...(body ? { secondRefPath: body } : {}),
      sceneRefPath,
      mode: body ? 'tri' : 'ref',
    };
  }
  return sceneRefPath ? { refImagePath: '', sceneRefPath, mode: 'ref' } : undefined;
}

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

// ---------- LLM 八项证据审查（drama-skills review-and-fixtures；机检通过后的人工级审查） ----------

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
