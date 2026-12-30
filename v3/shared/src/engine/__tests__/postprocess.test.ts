/**
 * 后处理测试（设计 §5.1⑥ / §5.3 COT 状态栏）
 * 管道：getRegexedString（ai_output 双 false 轨道，显示清理）→
 * parseStatusBlock（尾部 ```status 块解析剥离）→ parseChapterTitle（首行标题剥离+兜底）。
 */
import { describe, expect, it } from 'vitest';

import type { TavernRegexScript } from '@shared/tavern';

import {
  extractThinking,
  parseChapterTitle,
  parseStatusBlock,
  postprocessMessage,
  sanitizeOutput,
} from '../prompt/postprocess';

it('小说入库清掉独占末行的空角色标记，保留正文中的同名对话', () => {
  const story = '灯灭了。\n小说家：我知道。\n他走了。';
  for (const suffix of ['小说家:', '小说家：。','（新角色：沈遥。新势力：无。新世界观设定：无。）。',
    '（写作要求之外的一项辅助任务：重复说明\n没有新内容就输出 （空块）。除该块外不要输出任何解释。）。']) {
    expect(postprocessMessage(story + '\n\n' + suffix, { stripChatter: true }).content).toBe(story);
  }
});

it('中文章号由入库序号统一显示，不重复保留在标题里', () => {
  expect(parseChapterTitle('# 第一章 停在两点\n钟停了。').title).toBe('停在两点');
  expect(parseChapterTitle('# 第二十一章：错位\n钟响了。').title).toBe('错位');
});

/** 正则脚本快捷构造：ai_output（placement 2）双 false = 全时轨道 */
function makeScript(overrides: Partial<TavernRegexScript> = {}): TavernRegexScript {
  return {
    id: 's1',
    scriptName: '清理脚本',
    findRegex: '',
    replaceString: '',
    trimStrings: [],
    placement: [2],
    disabled: false,
    markdownOnly: false,
    promptOnly: false,
    runOnEdit: true,
    substituteRegex: 0,
    minDepth: -1,
    maxDepth: -1,
    ...overrides,
  };
}

describe('parseChapterTitle', () => {
  it('首行 `# 第N章 xxx` 剥离为标题，剩余为正文', () => {
    const { title, content } = parseChapterTitle('# 第3章 遗迹之门\n\n正文第一段。\n正文第二段。', undefined, 2);
    expect(title).toBe('遗迹之门'); // 章号前缀剥离：章号由入库侧权威决定（模型自拟章号常与实际错位）
    expect(content).toBe('正文第一段。\n正文第二段。');
  });

  it('首行 `# 纯标题`（无章节号）同样剥离', () => {
    const { title, content } = parseChapterTitle('# 风起之夜\n正文。', undefined, 4);
    expect(title).toBe('风起之夜');
    expect(content).toBe('正文。');
  });

  it('无标题标记时兜底 directive 首句（≤20 字）', () => {
    const { title, content } = parseChapterTitle(
      '正文开头没有标题行。',
      '主角推开遗迹大门，发现内部别有洞天，深处传来低语',
      6,
    );
    expect(title).toBe('主角推开遗迹大门，发现内部别有洞天，深处'); // 恰 20 字截断
    expect(content).toBe('正文开头没有标题行。');
  });

  it('无 directive 时兜底 `第N章`（index+1）', () => {
    const { title } = parseChapterTitle('只有正文。', undefined, 0);
    expect(title).toBe('第1章');
  });
});

describe('parseStatusBlock', () => {
  it('尾部 ```status 块解析为快照并从正文剥离；数值尝试转 number', () => {
    const raw = '正文结尾。\n\n```status\n等级: 12\n金币: 350.5\n状态: 轻伤\n```\n';
    const { statusSnapshot, content } = parseStatusBlock(raw);
    expect(statusSnapshot).toEqual({ 等级: 12, 金币: 350.5, 状态: '轻伤' });
    expect(content).toBe('正文结尾。');
  });

  it('无状态块时原样返回（statusSnapshot 为 undefined）', () => {
    const { statusSnapshot, content } = parseStatusBlock('普通正文。');
    expect(statusSnapshot).toBeUndefined();
    expect(content).toBe('普通正文。');
  });
});

describe('postprocessMessage 串联', () => {
  it('管道：正则显示清理 → 状态块剥离 → 标题解析', () => {
    const scripts = [
      makeScript({ findRegex: '【旁白：.*?】', replaceString: '' }),
      // promptOnly 脚本不应在显示轨运行
      makeScript({ findRegex: 'SECRET', replaceString: '已隐藏', promptOnly: true }),
    ];
    const result = postprocessMessage('# 第1章 开端\n【旁白：深夜】SECRET 正文。', {
      chapterIndex: 0,
      regexScripts: scripts,
    });
    expect(result.title).toBe('开端');
    expect(result.content).toBe('SECRET 正文。'); // 双 false 脚本生效、promptOnly 跳过
    expect(result.statusSnapshot).toBeUndefined();
  });

  it('状态块先剥离再解析标题：快照与标题同时产出', () => {
    const result = postprocessMessage('# 第2章 试炼\n正文内容。\n```status\nHP: 88\n```', {
      directive: '通过试炼',
      chapterIndex: 1,
    });
    expect(result.title).toBe('试炼');
    expect(result.content).toBe('正文内容。');
    expect(result.statusSnapshot).toEqual({ HP: 88 });
  });
});

describe('extractThinking（反馈⑨：思考流捕获供折叠展示）', () => {
  it('成对 <think>…</think> 块：内容提出、标签不保留、正文干净', () => {
    const { thinking, content } = extractThinking('<think>先铺雨夜氛围</think>正文第一句。');
    expect(thinking).toBe('先铺雨夜氛围');
    expect(content).toBe('正文第一句。');
  });

  it('<thinking> 变体与流中断的未闭合尾块同样提取', () => {
    expect(extractThinking('<thinking>构思A</thinking>正文。')).toEqual({ thinking: '构思A', content: '正文。' });
    const open = extractThinking('正文开头。<think>写到一半断了');
    expect(open.thinking).toBe('写到一半断了');
    expect(open.content).toBe('正文开头。');
  });

  it('多个思考块按序拼接；无思考块返回 null 且正文原样', () => {
    const multi = extractThinking('<think>甲</think>中段<thinking>乙</thinking>尾段。');
    expect(multi.thinking).toBe('甲\n\n乙');
    expect(multi.content).toBe('中段尾段。');
    const none = extractThinking('纯正文，没有任何思考块。');
    expect(none.thinking).toBeNull();
    expect(none.content).toBe('纯正文，没有任何思考块。');
  });

  it('postprocessMessage 透传 thinking 且 content 不含思考（extra.rawThinking 的数据源）', () => {
    const r = postprocessMessage('<think>提纲：雨夜逃亡</think># 第3章 遗迹之门\n正文。', {});
    expect(r.thinking).toBe('提纲：雨夜逃亡');
    expect(r.title).toBe('遗迹之门');
    expect(r.content).toBe('正文。');
  });

  it('sanitizeOutput 保持剥离行为：含思考块的正文净化后无残留', () => {
    expect(sanitizeOutput('<think>悄悄话</think>小说家：雨夜逃亡。', '小说家')).toBe('雨夜逃亡。');
  });
});
