import {describe,expect,it} from 'vitest';
import {outlineEvidence} from '../evidence';

const plan='陈舟拒绝拿出自己的画';
const check=(text:string)=>outlineEvidence(plan,text)[0]!;
describe('章纲中的拒绝与间接表达',()=>{
  it('缩短的回话和后文的间接叙述分别引用，不将称谓自动等同于姓名',()=>{
    const text='陈舟转过身：“说过了，不拿。”\n\n她知道父亲没有答应拿出画稿。';
    const m=check(text);
    expect(m.line).toBeUndefined();
    expect(m.passages).toEqual([{line:1,quote:text.split('\n')[0]},{line:3,quote:'她知道父亲没有答应拿出画稿。'}]);
  });
  it('使用职业称谓时展示拒绝被拍摄或描画的原话，不替作者认定身份',()=>{
    const [m]=outlineEvidence('合作社的一位成员不愿露脸','“脸不要拍。”裁缝说。\n“别画我的脸。”');
    expect(m?.line).toBeUndefined();
    expect(m?.passages?.map(p=>p.line)).toEqual([1,2]);
  });
  it.each(['陈舟同意拿出自己的画。','陈舟没有拒绝拿出自己的画。','陈舟拒绝拿出自己的画吗？',
    '陈舟看见老余拒绝拿出自己的画。','陈舟拒绝拿出自己的画，是吗？','陈舟并非拒绝拿出自己的画。'])('不能凭同一行的人物和物件认定拒绝：%s',text=>{
    expect(check(text).line).toBeUndefined();
  });
  it('直接拒绝仍能定位，不把相邻问句当作否定',()=>{
    expect(check('你问谁？陈舟拒绝拿出自己的画。还要再问吗？').line).toBe(1);
  });
  it('含前置动作的复合章纲沿用词组定位，不把时间条件误作姓名',()=>{
    expect(outlineEvidence('程雨查过许可证后拒绝订单','程雨对照许可证一看，决定不接订单。')[0]?.line).toBe(1);
  });
  it('否定的转述和换人不能作为拒绝的线索',()=>{
    expect(check('陈舟问老许，老许说：“不拿。”').passages).toBeUndefined();
    expect(check('陈舟并非不愿意拿出画。').passages).toBeUndefined();
  });
  it('同一人物明确说不愿时给出待核线索',()=>{
    expect(check('陈舟不愿拿出画稿。').passages?.[0]?.line).toBe(1);
  });
  it('只有反问、别人的拒绝或无关话题时不添加推断',()=>{
    expect(check('周姨说：“不拿。”\n陈舟说：“我不拿吗？”').passages).toBeUndefined();
    expect(outlineEvidence('一位客人不愿露脸','他抹了一把脸，没拍到好风景。')[0]?.passages).toBeUndefined();
  });
  it.each(['我脸可以画，窗边那个人的脸别画。','“不要拍她的脸。”我说。','我同意露脸，但是不要拍其他人的脸。'])('不能将对他人的保护当作本人拒绝：%s',text=>{
    expect(outlineEvidence('一位工人不愿露脸',text)[0]?.passages).toBeUndefined();
  });
});
