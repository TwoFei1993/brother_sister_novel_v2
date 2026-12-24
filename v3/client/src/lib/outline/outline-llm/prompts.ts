/**
 * LLM 兜底抽取 · 提示词构建（从 lib/outline/llm.ts 拆出）
 * 展板人设抽取与普通大纲抽取两套 system/user 提示词：只抽取不创作，原文用定界符隔离防提示注入。
 */

/** 原文在 user 提示词中的定界符（隔离文档，防提示注入式混淆） */
const DOC_DELIM = '<<<文档>>>';

/** 展板抽取：LLM 结构化人设条目（保留独有描述，剥离重复模板） */
export function buildCharacterSheetPrompt(text: string): { system: string; user: string } {
  const system =
    '你是严谨的中文文档结构化助手。你只做信息抽取：从原文中提取既有内容整理为字段，' +
    '不创作、不改写、不扩写、不补全原文没有的信息。只输出一个 JSON 对象，不要任何解释。';
  const user = [
    '请从下面的「人设展板」文档中抽取每个角色的条目信息，输出严格 JSON。',
    '',
    '要求：',
    '- 只抽取原文实际存在的信息，不创作、不改写描述原文',
    '- name 取角色名；identity 取身份描述；group 取该条目所属分部标题（文档未分部则为空字符串）',
    '- description 保留该角色独有的描述原文；若原文存在多个角色重复出现的模板句（统一画质、统一版式、固定开头结尾等），不要写入 description',
    '- age 取描述中出现的年龄数字（如「18岁」记为 18）；未提及则省略该字段',
    '- 只输出 JSON：{"characters":[{"name":"…","identity":"…","group":"…","description":"…","age":16}]}',
    '',
    '待抽取文档：',
    DOC_DELIM,
    text,
    DOC_DELIM,
  ].join('\n');
  return { system, user };
}

/** 普通大纲抽取：人物 / 背景 / 势力 / 矛盾 / 金手指 / 章节大纲 */
export function buildOutlinePrompt(text: string): { system: string; user: string } {
  const system =
    '你是严谨的中文文档结构化助手。你只做信息抽取：从原文中提取既有内容整理为字段，' +
    '不创作、不改写、不扩写、不补全原文没有的信息。只输出一个 JSON 对象，不要任何解释。';
  const user = [
    '请从下面的网文大纲中抽取设定要素，输出严格 JSON。',
    '',
    '要求：',
    '- 只抽取原文实际存在的信息，不创作、不改写',
    '- characters[].name 取人名；role 取身份（如 哥哥/妹妹/男主）；personality 取性格与能力描述原文',
    '- background 取故事/世界背景原文；factions 取势力相关描述原文；conflict 取核心矛盾/冲突描述原文',
    '- ability 取全作金手指/特殊能力设定原文（无则空字符串）',
    '- chapters 按原文出现的「第N章」顺序抽取章级大纲：index 为章号数字，title 取章题，plot 取该章剧情要点；最多抽前 50 章，未提及则为空数组',
    '- 原文未提及的字段输出空字符串，characters/chapters 未提及则为空数组',
    '- 只输出 JSON：{"characters":[{"name":"…","role":"…","personality":"…"}],"background":"…","factions":"…","conflict":"…","ability":"…","chapters":[{"index":1,"title":"…","plot":"…"}]}',
    '',
    '待抽取大纲：',
    DOC_DELIM,
    text,
    DOC_DELIM,
  ].join('\n');
  return { system, user };
}
