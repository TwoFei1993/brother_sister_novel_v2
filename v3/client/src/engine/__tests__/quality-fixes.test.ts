/**
 * 质量测试（docs/质量测试报告.md）发现的缺陷修复回归：
 * - 内置卫生层 sanitizeOutput：思考块/名字前缀/嵌套标题
 * - 兜底预设 buildFallbackPreset：novel/chat 双模式主提示词
 */
import { describe, expect, it } from 'vitest';
import { aiVersion } from '@shared/message';

import { postprocessMessage, sanitizeOutput } from '../prompt/postprocess';
import { buildFallbackPreset } from '../../hooks/generation-pipeline';

describe('内置卫生层 sanitizeOutput', () => {
  it('剥离成对思考块（含 thinking 变体，大小写不敏感）', () => {
    const raw = '<thinking>先想一下</thinking>正文开始。';
    expect(sanitizeOutput(raw)).toBe('正文开始。');
    expect(sanitizeOutput('<THINK>abc</THINK>正文')).toBe('正文');
  });

  it('剥离流中断产生的未闭合思考块', () => {
    expect(sanitizeOutput('正文。<think>没写完就被截断')).toBe('正文。');
  });

  it('剥离正文开头的角色名前缀（自定义与内置名）', () => {
    expect(sanitizeOutput('Seraphina: 早上好。', 'Seraphina')).toBe('早上好。');
    expect(sanitizeOutput('小说家：第二章内容', '小说家')).toBe('第二章内容');
  });

  it('剥离首行之后的嵌套标题行（首行章节标题豁免，交给标题解析）', () => {
    const raw = '# 第一章 开端\n正文第一段。\n## 卷一 · 风起\n正文第二段。';
    expect(sanitizeOutput(raw)).toBe('# 第一章 开端\n正文第一段。\n正文第二段。');
  });
});

describe('兜底预设 buildFallbackPreset', () => {
  it('novel（directive）：主提示词为小说作家语义', () => {
    const p = buildFallbackPreset('directive');
    const main = p.prompts.find((x) => x.identifier === 'main');
    expect(main?.content).toContain('小说作家');
    expect(p.prompts.some((x) => x.identifier === 'jailbreak')).toBe(true);
    // marker 骨架保留（世界书装填位不丢）
    expect(p.prompt_order?.[0]?.order.some((o) => o.identifier === 'worldInfoBefore')).toBe(true);
  });

  it('chat（userMessage）：主提示词为角色扮演语义且含 {{char}} 宏', () => {
    const p = buildFallbackPreset('userMessage');
    const main = p.prompts.find((x) => x.identifier === 'main');
    expect(main?.content).toContain('{{char}}');
    expect(main?.content).not.toContain('小说作家');
  });

  it('novel 兜底主提示词字数透传设置值（不再硬编码 1500）', () => {
    const p = buildFallbackPreset('directive', 'medium', 5000);
    const main = p.prompts.find((x) => x.identifier === 'main');
    expect(main?.content).toContain('每章正文 5000 字左右');
    expect(main?.content).not.toContain('1500');
  });
});

describe('novel 写作要求注入（requirements）', () => {
  it('buildChapterRequirement 含字数下限与输出纪律', async () => {
    const { buildChapterRequirement } = await import('../prompt/novel/requirements');
    const text = buildChapterRequirement(3000);
    expect(text).toContain('【本章写作要求】');
    expect(text).toContain('【字数纪律（硬性要求）】');
    expect(text).toContain('3000 字左右');
    expect(text).toContain('System');
    expect(text).toContain('禁止');
  });

  it('创作目标进度：前期章节注入规划总章数与埋伏笔提示，接近尾声注入收束提示', async () => {
    const { buildChapterRequirement } = await import('../prompt/novel/requirements');
    const early = buildChapterRequirement(3000, { chapter: 5, total: 100 });
    expect(early).toContain('规划约 100 章');
    expect(early).toContain('第 5 章');
    expect(early).toContain('伏笔');
    const late = buildChapterRequirement(3000, { chapter: 90, total: 100 });
    expect(late).toContain('尾声阶段');
    expect(late).toContain('回收已埋伏笔');
    // 无进度（chat 兜底等场景）不注入节奏段
    expect(buildChapterRequirement(3000)).not.toContain('全书节奏');
  });
});

describe('postprocessMessage 集成卫生层', () => {
  it('思考块与名字前缀在完整管道中被剥离', () => {
    const r = postprocessMessage('<think>提纲</think>小说家：雨夜逃亡。', {
      speakerName: '小说家',
      directive: '开篇：雨夜逃亡',
    });
    expect(r.content).toBe('雨夜逃亡。');
  });
});

describe('提纲分离 splitOutline', () => {
  it('分离带标记词的要点提纲（列表式）', async () => {
    const { splitOutline } = await import('../prompt/postprocess');
    const content = '**本章要点**\n- 林枫在便利店发现异响\n- 神秘店员现身\n- 结尾留下悬念\n\n天蒙蒙亮的时候，林枫被一阵急促的脚步声惊醒。他几乎是本能地从床上弹起。';
    const r = splitOutline(content);
    expect(r.outline).toContain('本章要点');
    expect(r.body).toBe('天蒙蒙亮的时候，林枫被一阵急促的脚步声惊醒。他几乎是本能地从床上弹起。');
  });

  it('分离编号式提纲（含引导行「剧情走向：」）', async () => {
    const { splitOutline } = await import('../prompt/postprocess');
    const content = '剧情走向：\n1. 开篇雨夜\n2. 追兵现身\n\n雨点砸在窗棂上，她攥紧了那半块玉佩。';
    const r = splitOutline(content);
    expect(r.outline).toContain('剧情走向');
    expect(r.body.startsWith('雨点砸在窗棂上')).toBe(true);
  });

  it('无提纲标记时原样返回（正文以列表开头不算提纲）', async () => {
    const { splitOutline } = await import('../prompt/postprocess');
    const content = '- 第一天\n- 第二天\n这样的日子持续了很久，直到那个人的出现改变了一切。';
    const r = splitOutline(content);
    expect(r.outline).toBeUndefined();
    expect(r.body).toBe(content);
  });
});

describe('防失忆：planContext 上下文规划', () => {
  it('预算充足时全量保留', async () => {
    const { planContext } = await import('../../hooks/generation-pipeline');
    const msgs = [1, 2, 3].map((i) => ({ id: `m${i}`, role: 'assistant' as const, name: '小说家', content: '短'.repeat(50), createdAt: i, swipes: [aiVersion('短'.repeat(50), 'v1', i)], swipeId: 0, extra: {} }));
    const r = planContext(msgs, 10000);
    expect(r.dropped).toHaveLength(0);
    expect(r.kept).toHaveLength(3);
  });

  it('超预算时从最旧侧切出待摘要区（保留最新）', async () => {
    const { planContext } = await import('../../hooks/generation-pipeline');
    const long = '字'.repeat(3000);
    const msgs = [1, 2, 3, 4].map((i) => ({ id: `m${i}`, role: 'assistant' as const, name: '小说家', content: long, createdAt: i, swipes: [aiVersion(long, 'v1', i)], swipeId: 0, extra: {} }));
    const r = planContext(msgs, 5000); // 每条约 4500 token，预算只装得下 1 条
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0].id).toBe('m4');
    expect(r.dropped.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });
});

describe('无标签思维流剥离（质检T4 实测泄露形态）', () => {
  it('标记行优先：取「【正文】」之后的内容', async () => {
    const { stripLooseThinking } = await import('../prompt/postprocess');
    const raw = '让我先构思一下。\n\n场景设定：黄昏的学校。\n\n【正文】\n\n黄昏时分，我赶到了学校。「铃奈！」我推开了教导处的门。';
    expect(stripLooseThinking(raw)).toBe('黄昏时分，我赶到了学校。「铃奈！」我推开了教导处的门。');
  });

  it('无标记时按规划段落剥离（对照质检T4 用户粘贴样本形态）', async () => {
    const { stripLooseThinking } = await import('../prompt/postprocess');
    const raw = [
      '让我先理解一下当前的情况：',
      '',
      '场景回顾：上一轮剧情中，兄妹俩在老城区的面馆吃完饭，正准备去逛夜市。',
      '',
      '我需要构思如何自然地衔接这个剧情跳跃。',
      '',
      '写作风格：日系轻小说，以对话为主。',
      '',
      '黄昏时分，我赶到了学校，教导处的门在我面前显得格外沉重。「铃奈，是谁干的。」我的声音很平静，平静得连我自己都意外。',
    ].join('\n');
    const r = stripLooseThinking(raw);
    expect(r.startsWith('黄昏时分')).toBe(true);
    expect(r).not.toContain('场景回顾');
  });

  it('整段都是思考流时不剥离（防清空保护）', async () => {
    const { stripLooseThinking } = await import('../prompt/postprocess');
    const raw = '让我开始写正文。\n\n我需要确保对话占比 60%。\n\n字数要求：800-1200 字。\n\n多回复选项设计：4 个选项。';
    expect(stripLooseThinking(raw)).toBe(raw);
  });
});

describe('尾部元信息块剥离（质检T4 用户实地反馈形态）', () => {
  it('正文后的 A-D 选项块+剧情摘要整体截断', async () => {
    const { stripTailMeta, presentable } = await import('../prompt/postprocess');
    const raw = [
      '「哥，你盯着我看干嘛啦。」铃奈吸溜了一大口面条。',
      '「没什么，只是看你吃这么香。」我放下筷子笑了。',
      '车轮终于顺畅地转了起来，哥哥站起来拍了拍手上的油渍。',
      'A. 我牵起她的手：「走慢点，别摔了。」',
      'B. 我无奈叹气：「就知道乱花钱，钱包又要空了。」',
      'C. 我看向她的脸色：「今天脸色不错吗？」',
      'D. 我掏出钱结账，催促道：「快点，夜市一会就收摊了。」',
      '',
      '在老城区的街边老面馆，兄妹二人吃着晚饭，回忆起过去的艰难时光。',
    ].join('\n');
    const r = stripTailMeta(raw);
    expect(r).not.toContain('A. 我牵起她的手');
    expect(r).not.toContain('在老城区的街边老面馆');
    expect(r.startsWith('「哥，你盯着我看干嘛啦。」')).toBe(true);
    // presentable 组合链不受影响
    expect(presentable(raw)).not.toContain('B. 我无奈叹气');
  });

  it('首行「## 正文」标记头剥离', async () => {
    const { presentable } = await import('../prompt/postprocess');
    const raw = '## 正文\n\n随着老城区深秋傍晚的夕阳拉长，我夹起一筷子热气腾腾的碱面，送进嘴里。';
    expect(presentable(raw)).toBe('随着老城区深秋傍晚的夕阳拉长，我夹起一筷子热气腾腾的碱面，送进嘴里。');
  });

  it('前部选项形文本（位置阈值前）与单行选项不触发截断', async () => {
    const { stripTailMeta } = await import('../prompt/postprocess');
    // 选项形行位于全文前部（<40%），不在尾部元信息区
    const early = ['A. 开头第一行', 'B. 开头第二行', '叙述一。', '叙述二。', '叙述三。', '叙述四。'].join('\n');
    expect(stripTailMeta(early)).toBe(early);
    // 尾部仅单行选项形（不足 ≥2 行连续），不构成选项块
    const single = ['叙述一。', '叙述二。', '叙述三。', '叙述四。', '叙述五。', '附注：A. 备忘'].join('\n');
    expect(stripTailMeta(single)).toBe(single);
  });
});

describe('标签化元信息剥离（质检T4 实地检查形态）', () => {
  it('HTML 注释提示从正文中移除', async () => {
    const { presentable } = await import('../prompt/postprocess');
    const raw = '<!-- 1. 确立视角与场景基调 --> 随着夕阳拉长，我夹起一筷子碱面。<!-- 2. 对话为主 -->';
    expect(presentable(raw)).toBe('随着夕阳拉长，我夹起一筷子碱面。');
  });

  it('<reply> 选项块与 <S-summary> 摘要块整体移除（含未闭合；正文主体占比达 30% 门槛）', async () => {
    const { presentable } = await import('../prompt/postprocess');
    const closed = '夜色渐深，兄妹俩沿着古道走向城堡大门。\n<reply>\nA. 选项一\nB. 选项二\n</reply>\n<S-summary>兄妹吃完面。</S-summary>';
    expect(presentable(closed)).toBe('夜色渐深，兄妹俩沿着古道走向城堡大门。');
    const unclosed = '夜色渐深，兄妹俩沿着古道走向城堡大门。\n<reply>\nA. 选项一\nB. 选项二';
    expect(presentable(unclosed)).toBe('夜色渐深，兄妹俩沿着古道走向城堡大门。');
  });

  it('未闭合标签剥离两道收紧（深度测试回归）：单字符标签不剥；剥后剩余 <30% 保留原文', async () => {
    const { sanitizeOutput } = await import('../prompt/postprocess');
    // 标签名 1 字符（如「<3」「a<b>」残片误匹配形态）→ 不剥，保留原文
    const single = '他说这颗心是 <3 级的。后面还有一段完整的叙述文字，不应被标签规则误清。';
    expect(sanitizeOutput(single)).toBe(single);
    // 剥后剩余不足全文 30%（标签体吞掉大半正文）→ 视为误判，保留原文
    const swallow = '<xy>极少正文';
    expect(sanitizeOutput(swallow)).toBe(swallow);
    // 剩余充足时照常剥（正常未闭合形态仍生效）
    const normal = '这是足够长的正文开头，用来满足剩余比例门槛的要求。'.repeat(2) + '<xy>被截断的尾巴';
    expect(sanitizeOutput(normal)).not.toContain('被截断的尾巴');
  });
});

describe('chat 模式净化收尾（对话实测反馈）', () => {
  it('无冒号角色名前缀只剥一层（保留对白里的称呼）', async () => {
    const { sanitizeOutput } = await import('../prompt/postprocess');
    expect(sanitizeOutput('哥哥哥哥，你快看这个！', '哥哥')).toBe('哥哥，你快看这个！');
    expect(sanitizeOutput('妹妹，你没事吧。', '哥哥')).toBe('妹妹，你没事吧。');
    expect(sanitizeOutput('Seraphina 的森林很安静。', 'Seraphina')).toBe('Seraphina 的森林很安静。');
  });

  it('完整净化链：预设片段 <Aniplex> 与思维流在 presentable 中清除', async () => {
    const { presentable } = await import('../prompt/postprocess');
    const raw = '妹妹妹妹<Aniplex>只写角色行为语言</Aniplex>\n\n让我理清思路。用户扮演的是哥哥。\n\n「哥哥，你快看这个！」妹妹举起手中的模型。';
    const r = presentable(raw, '妹妹');
    expect(r).not.toContain('<Aniplex>');
    expect(r).not.toContain('让我理清思路');
    expect(r).toContain('你快看这个');
  });
});

describe('孤立闭合标签复读段剥离（深度测试 D4 回归）', () => {
  it('剥离开头 </Tag>…</Tag> 复读片段（无开标签形态，实测 MiniMax 复读提示词包裹段）', async () => {
    const { sanitizeOutput } = await import('../prompt/postprocess');
    const raw = '</Aniplex>只写角色行为语言，不做作者视角说明；不揭示内在动机。</Aniplex>\n\n那只透明的小东西蹦跳着离开。';
    const r = sanitizeOutput(raw);
    expect(r).not.toContain('Aniplex');
    expect(r).not.toContain('只写角色行为语言');
    expect(r).toContain('那只透明的小东西');
  });

  it('剥后正文过短时保护性放弃（防误清）', async () => {
    const { sanitizeOutput } = await import('../prompt/postprocess');
    const raw = '</Aniplex>短指令</Aniplex>好';
    expect(sanitizeOutput(raw)).toBe(raw);
  });

  it('正文中间的孤立闭合标签不动（只处理开头复读形态）', async () => {
    const { sanitizeOutput } = await import('../prompt/postprocess');
    const raw = '正文开头。中间有 </Aniplex> 样本不剥离。';
    expect(sanitizeOutput(raw)).toContain('</Aniplex>');
  });
});

describe('chat 串名泄露剥离（深度测试低危反馈）', () => {
  it('他人名「名：」前缀在首行被剥离（带 otherNames）', async () => {
    const { presentable } = await import('../prompt/postprocess');
    const r = presentable('哥哥： 我回来了。', '妹妹', ['哥哥', '妹妹']);
    expect(r).toBe('我回来了。');
  });

  it('无冒号的对白称呼不误伤', async () => {
    const { presentable } = await import('../prompt/postprocess');
    expect(presentable('哥哥，你快看这个！', '妹妹', ['哥哥', '妹妹'])).toBe('哥哥，你快看这个！');
  });
});

describe('buildStyleExecution / buildChapterRequirement 基调文风执行（用户反馈①：指定治愈却写压抑）', () => {
  it('内置基调映射为写法级指令（治愈：禁压抑、期待感钩子）', async () => {
    const { buildStyleExecution } = await import('../prompt/novel/requirements');
    const block = buildStyleExecution({ tones: ['温情治愈'], style: '' });
    expect(block).toContain('【基调与文风（最高优先级）】');
    expect(block).toContain('禁止渲染压抑');
    expect(block).toContain('期待感');
  });

  it('自定义基调透传 + 文风注入；全空 → 空串不注入', async () => {
    const { buildStyleExecution } = await import('../prompt/novel/requirements');
    expect(buildStyleExecution({ tones: ['慢节奏种田'], style: '晋江风' })).toContain('慢节奏种田');
    expect(buildStyleExecution({ tones: [], style: '' })).toBe('');
  });

  it('buildChapterRequirement 注入基调执行块且声明优先级高于悬念纪律', async () => {
    const { buildChapterRequirement } = await import('../prompt/novel/requirements');
    const text = buildChapterRequirement(3000, undefined, { tones: ['温情治愈'], style: '' });
    expect(text).toContain('【基调与文风（最高优先级）】');
    expect(text).toContain('以基调规定的方式执行');
    // 不传 styleBits 保持旧行为（无基调块）
    expect(buildChapterRequirement(3000)).not.toContain('【基调与文风（最高优先级）】');
  });

  it('buildContinueRequirement：续写轮不要求章标题、明令禁止重开（用户反馈③）', async () => {
    const { buildContinueRequirement, buildChapterRequirement } = await import('../prompt/novel/requirements');
    const cont = buildContinueRequirement(3000);
    expect(cont).not.toContain('第一行先输出本章标题');
    expect(cont).toMatch(/严禁|严格禁止/);
    expect(cont).toContain('从它的结尾无缝接着往下写');
    // 常规要求块仍要求标题（回归锚定）
    expect(buildChapterRequirement(3000)).toContain('第一行先输出本章标题');
  });

  it('视角节奏纪律进主提示词与要求块（用户反馈④）', async () => {
    const { buildNovelMainPrompt, buildChapterRequirement } = await import('../prompt/novel/requirements');
    expect(buildNovelMainPrompt(3000).content).toContain('第三人称限制视角');
    expect(buildChapterRequirement(3000)).toContain('第三人称限制视角');
    expect(buildChapterRequirement(3000)).toContain('对话不宜连续超过三句');
  });
});

describe('分段生成 + 本章加长/续写（用户需求：单段太长拆分；卷章之外支持加长/续写）', () => {
  it('pickChapterRequirement 分段：字数行按段改写、非末段不收尾、末段收束留悬念', async () => {
    const { pickChapterRequirement } = await import('../prompt/novel/requirements');
    const seg1 = pickChapterRequirement({ targetWords: 5000, segment: { part: 1, parts: 2, words: 2500 } });
    expect(seg1).toContain('第 1/2 段');
    expect(seg1).toContain('本段写约 2500 字');
    expect(seg1).toContain('不要收尾');
    expect(seg1).toContain('不需要章末悬念钩子');
    const segFinal = pickChapterRequirement({ targetWords: 5000, segment: { part: 2, parts: 2, words: 2500 } });
    expect(segFinal).toContain('本段是最后一段');
    expect(segFinal).toContain('本段是本章收尾');
  });

  it('pickChapterRequirement 分段续写轮：续写字数按段、非末段不收束', async () => {
    const { pickChapterRequirement } = await import('../prompt/novel/requirements');
    const cont = pickChapterRequirement({ continuation: true, targetWords: 5000, segment: { part: 2, parts: 3, words: 2500 } });
    expect(cont).toContain('本段写约 2500 字');
    expect(cont).toContain('后续还会继续写');
    const contFinal = pickChapterRequirement({ continuation: true, targetWords: 5000 });
    expect(contFinal).toContain('立即收束本章');
  });

  it('buildExpandRequirement：扩写=情节不变原地加厚，要求输出完整章带标题', async () => {
    const { buildExpandRequirement } = await import('../prompt/novel/requirements');
    const req = buildExpandRequirement(4500);
    expect(req).toContain('扩写');
    expect(req).toContain('保持情节、对话内容、人物关系与事实完全不变');
    expect(req).toContain('全文约 4500 字');
    expect(req).toContain('3600 至 6300 字');
    expect(req).toContain('# 第N章 标题');
  });

  it('无分段时常规要求块保持原字数行（回归）', async () => {
    const { pickChapterRequirement } = await import('../prompt/novel/requirements');
    const plain = pickChapterRequirement({ targetWords: 3000 });
    expect(plain).toContain('本章正文 3000 字左右');
    expect(plain).not.toContain('分段生成');
  });
});
