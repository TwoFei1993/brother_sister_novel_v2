import {describe, expect, it} from 'vitest';
import {outlineEvidence} from './evidence';

// 20 章样例：章纲分项与正文行一一对应（第 5 章行内仅含两个词组，为部分命中）
const CH_STEP: readonly string[] = [
  '林川抵达青石镇', '沈青在码头打听消息', '两人夜探旧仓库', '密信藏进暗格',
  '周扒皮克扣工钱', '林川当街揭穿骗局', '沈青收留孤女阿禾', '阿禾认出仇人赵三',
  '赵三派人夜袭木屋', '兄妹携阿禾撤离渡口', '船夫老周仗义相救', '三人暂避芦苇荡',
  '林川旧伤复发昏倒', '沈青上山采药', '阿禾智退追兵', '赵三勾结官府缉拿',
  '老周送来突围地图', '兄妹夜渡黑水河', '赵三追至河岸坠马', '一行人启程远赴京城',
];

const CH_BODY: readonly string[] = [
  '清晨的薄雾里，林川抵达青石镇，只见城门矮旧。',
  '沈青在码头打听消息，船工们三缄其口。',
  '两人夜探旧仓库，梁上积灰簌簌落下。',
  '他们把密信藏进暗格，又用柴堆掩住柜门。',
  '账房里，周扒皮把工钱砍去一半。',
  '林川当街揭穿骗局，围观人群哗然。',
  '沈青收留孤女阿禾，给她煮了一碗热粥。',
  '阿禾认出仇人赵三，浑身发抖。',
  '当夜赵三派人夜袭木屋，火把照亮院墙。',
  '天未亮兄妹携阿禾撤离渡口，船票花光了积蓄。',
  '船夫老周仗义相救，把三人藏进货舱。',
  '三人暂避芦苇荡，蚊虫多得吓人。',
  '林川旧伤复发昏倒，额头滚烫。',
  '沈青上山采药，摔破了两处膝盖。',
  '阿禾智退追兵，用假脚印引开岔道。',
  '赵三勾结官府缉拿兄妹，告示贴满全城。',
  '老周送来突围地图，图上标着暗哨位置。',
  '兄妹夜渡黑水河，桨声压得很低。',
  '赵三追至河岸坠马，摔断了一条腿。',
  '风波过后，一行人启程远赴京城。',
];

describe('章纲分项', () => {
  it('句号分号换行混合均正确分项', () => {
    const plot = '林川取回行李。沈青留下字条；两人登上马车\n马车驶出城门';
    const text = [
      '林川取回行李，顺手把车票塞进帽檐。',
      '沈青留下字条，压在茶碗底下。',
      '两人登上马车，车轮碾过水洼。',
      '马车驶出城门时，天刚蒙蒙亮。',
    ].join('\n');
    const results = outlineEvidence(plot, text);
    expect(results).toHaveLength(4);
    const steps = results.map((r) => r.step).join('|');
    for (const key of ['取回行李', '留下字条', '登上马车', '驶出城门']) {
      expect(steps).toContain(key);
    }
    results.forEach((r, i) => expect(r.line, `分项${i + 1}行号`).toBe(i + 1));
  });

  it('空白分项略过', () => {
    expect(outlineEvidence('。。；\n   \n。', '任意正文')).toHaveLength(0);
    const results = outlineEvidence('林川取回行李。。；\n沈青留下字条', '林川取回行李，车票塞进帽檐。');
    expect(results).toHaveLength(2);
    expect(results[0]!.line).toBe(1);
    expect(results[1]!.line).toBeUndefined();
  });
});

describe('证据匹配', () => {
  it('20章样例逐章命中且行号从1计', () => {
    const results = outlineEvidence(CH_STEP.join('\n'), CH_BODY.join('\n'));
    expect(results).toHaveLength(20);
    results.forEach((r, i) => {
      expect(r.line, `第${i + 1}章应命中第${i + 1}行`).toBe(i + 1);
      const quote = r.quote ?? '';
      expect(quote.length, `第${i + 1}章引文非空`).toBeGreaterThan(0);
      expect(quote.length).toBeLessThanOrEqual(120);
      expect(CH_BODY[i]!.includes(quote), `第${i + 1}章引文须为该行原文截取`).toBe(true);
    });
  });

  it('完整短语优先于部分命中', () => {
    const plot = '林川当街揭穿骗局。';
    const text = [
      '清晨的集市人声鼎沸。',
      '林川挤在人群里看了半晌。',
      '骗局传开后，摊主们拍手称快。',
      '林川当街揭穿骗局，围观者哗然。',
      '后来林川说起那场骗局，语气平静。',
    ].join('\n');
    const results = outlineEvidence(plot, text);
    expect(results).toHaveLength(1);
    expect(results[0]!.line).toBe(4);
    expect(text.split('\n')[3]!.includes(results[0]!.quote ?? '')).toBe(true);
  });

  it('两个不同词组同行即部分命中', () => {
    const plot = '林川当街揭穿骗局。';
    const text = '夜里收摊时，林川说起那场骗局，语气已经平静。';
    const results = outlineEvidence(plot, text);
    expect(results).toHaveLength(1);
    expect(results[0]!.line).toBe(1);
    expect(results[0]!.quote).toBeDefined();
  });

  it('单个通用词重合不判中', () => {
    const r1 = outlineEvidence('客人散场回家。', '他沿着河堤慢慢回家，影子被路灯拉得很长。');
    expect(r1).toHaveLength(1);
    expect(r1[0]!.line).toBeUndefined();
    expect(r1[0]!.quote).toBeUndefined();
    const r2 = outlineEvidence('妹妹在码头告别。', '码头上人声嘈杂，货船拉响了汽笛。');
    expect(r2).toHaveLength(1);
    expect(r2[0]!.line).toBeUndefined();
    expect(r2[0]!.quote).toBeUndefined();
  });

  it('跨行词组分散不判中', () => {
    const plot = '林川深夜潜入仓库救出沈青。';
    const text = [
      '林川翻过院墙时踩空了半步。',
      '仓库的大门锈死了，他绕向后窗。',
      '沈青在草垛后面缩成一团。',
    ].join('\n');
    const results = outlineEvidence(plot, text);
    expect(results).toHaveLength(1);
    expect(results[0]!.line).toBeUndefined();
    expect(results[0]!.quote).toBeUndefined();
  });

  it('跨行拼接完整短语不判中', () => {
    const plot = '阿禾烧账本灭迹。';
    const text = '火盆就在廊下，阿禾烧\n账本时手一抖，火苗燎了袖口。';
    const results = outlineEvidence(plot, text);
    expect(results).toHaveLength(1);
    expect(results[0]!.line).toBeUndefined();
    expect(results[0]!.quote).toBeUndefined();
  });

  it('超长行引文截断在120字以内', () => {
    const filler = '镇口的青石板路被雨水洗得发亮，挑担的货郎一路吆喝着走过茶棚与当铺。';
    const long = filler + filler + filler + '林川在钟楼下与人交接情报，随后混入赶集的人群。';
    const results = outlineEvidence('林川在钟楼下与人交接情报。', long);
    expect(results).toHaveLength(1);
    expect(results[0]!.line).toBe(1);
    const quote = results[0]!.quote ?? '';
    expect(quote.length).toBeGreaterThan(0);
    expect(quote.length).toBeLessThanOrEqual(120);
    expect(long.includes(quote)).toBe(true);
    expect(quote).toContain('林川在钟楼下与人交接情报');
  });

  it('无证据只返回step', () => {
    const plot = '林川买了一把新伞。沈青学会了划桨。';
    const text = '镇上落了三天雨，屋檐下的水帘连成了线。';
    const results = outlineEvidence(plot, text);
    expect(results).toHaveLength(2);
    for (const r of results) {
      expect(r.line).toBeUndefined();
      expect(r.quote).toBeUndefined();
      expect(r.step.length).toBeGreaterThan(0);
    }
    expect(outlineEvidence(plot, '').every((r) => r.line === undefined)).toBe(true);
  });
});
