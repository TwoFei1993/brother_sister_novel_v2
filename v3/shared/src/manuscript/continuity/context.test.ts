/**
 * isCurrent 契约测试。
 *
 * 契约：输入中文单分句，判断可否作为小说「当下事实」证据。
 * - false：空串、回忆、传闻、梦境、假设、否定、疑问、全引号对白
 * - true ：平实陈述（含状态变化「不再是」、引语标记「林川说」）
 * - 人名（如若兰、梦琪）含「若」「梦」等关键字时不得误判
 */
import { describe, expect, it } from 'vitest';

import { isCurrent } from './context';

describe('isCurrent：非当下事实返回 false', () => {
  it('空串不是证据', () => {
    expect(isCurrent('')).toBe(false);
  });

  it('全引号对白不是旁白证据', () => {
    expect(isCurrent('“林川死了。”')).toBe(false);
    expect(isCurrent('「林川复活了。」')).toBe(false);
  });

  it('否定陈述不是证据', () => {
    expect(isCurrent('林川并没有死')).toBe(false);
    expect(isCurrent('林川没有拿走玉佩')).toBe(false);
  });

  it('传闻不是证据', () => {
    expect(isCurrent('据说林川死了')).toBe(false);
    expect(isCurrent('听说沈青连夜出城')).toBe(false);
    expect(isCurrent('传闻林川身怀秘籍')).toBe(false);
  });

  it('疑问不是证据', () => {
    expect(isCurrent('林川会回来吗？')).toBe(false);
    expect(isCurrent('谁动了那封信？')).toBe(false);
    expect(isCurrent('林川死了吗')).toBe(false);
  });

  it('假设不是证据', () => {
    expect(isCurrent('若是林川复活')).toBe(false);
    expect(isCurrent('如果林川回来了')).toBe(false);
    expect(isCurrent('假如沈青知道真相')).toBe(false);
  });

  it('回忆不是证据', () => {
    expect(isCurrent('林川回忆起当年大火')).toBe(false);
    expect(isCurrent('林川记得父亲的叮嘱')).toBe(false);
    expect(isCurrent('林川想起五年前的那夜')).toBe(false);
  });

  it('梦境不是证据', () => {
    expect(isCurrent('林川梦见沈青落水')).toBe(false);
    expect(isCurrent('林川从梦中惊醒')).toBe(false);
  });
});

describe('isCurrent：当下事实返回 true', () => {
  it('契约样例：平实陈述', () => {
    expect(isCurrent('林川死了')).toBe(true);
    expect(isCurrent('林川复活了')).toBe(true);
    expect(isCurrent('沈青把玉佩交给林川')).toBe(true);
    expect(isCurrent('林川说')).toBe(true);
  });

  it('边界：状态变化「不再是」与单纯否定「不是」', () => {
    expect(isCurrent('林川不再是捕快')).toBe(true);
    expect(isCurrent('林川不是捕快')).toBe(false);
  });

  it('边界：无引号的间接引语仍是陈述', () => {
    expect(isCurrent('林川说玉佩是真的')).toBe(true);
  });

  it('边界：人名含「若」「梦」不误判', () => {
    expect(isCurrent('若兰死了')).toBe(true);
    expect(isCurrent('梦琪复活了')).toBe(true);
    expect(isCurrent('若兰把信交给梦琪')).toBe(true);
  });

  it('一般平实动作陈述是证据', () => {
    expect(isCurrent('林川把刀放回鞘中')).toBe(true);
    expect(isCurrent('沈青流下眼泪')).toBe(true);
  });
});
