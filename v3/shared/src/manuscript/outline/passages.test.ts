import {describe,expect,it} from 'vitest';
import {outlineEvidence} from '../evidence';
import {scan} from '../inspect';

const plot='轮船进港，姐妹来到旧厂，工人把纸箱搬上阁楼。';
const findings=(text:string)=>scan([{chapter:1,text,plot}],4000).filter(f=>f.kind.startsWith('章纲'));
describe('多段章纲定位',()=>{
  it('按顺序逐段摘录原句，空行保留行号',()=>{
    const text='傍晚轮船进港。\r\n\r\n姐妹来到旧厂。\r\n她们看见工人把纸箱搬上阁楼。';
    const [m]=outlineEvidence(plot,text);
    expect(m?.passages?.map(p=>p.line)).toEqual([1,3,4]);
    for(const p of m!.passages!)expect(text.split(/\r?\n/)[p.line-1]).toContain(p.quote);
    expect(findings(text)).toEqual([]);
  });
  it('不把开头两句当作整项落实，删去结局也要提示',()=>{
    expect(findings('轮船进港，姐妹来到旧厂。')).toHaveLength(1);
    expect(findings('轮船进港。\n姐妹来到旧厂。')).toHaveLength(1);
    expect(findings('轮船进港，姐妹来到旧厂。\n工人没把纸箱搬上阁楼。')).toHaveLength(1);
  });
  it('同一行不重复引用；分句很短时原文逐字相符仍算匹配',()=>{
    const same='夜里轮船进港，姐妹来到旧厂，工人把纸箱搬上阁楼。';
    expect(outlineEvidence(plot,same)[0]?.passages?.length??1).toBe(1);
    expect(outlineEvidence('停电，仓库一片漆黑。','停电，仓库一片漆黑。')[0]?.line).toBe(1);
  });
  it('每段只有一个短词时给出线索，仍待核对',()=>{
    const text='船进港时天色已晚。\n姐妹俩撑开伞。\n\n旧厂里漆黑一片。\n纸箱已经泡透。';
    const [m]=outlineEvidence(plot,text);
    expect(m?.line).toBeUndefined();
    expect(m?.passages?.map(p=>p.line)).toEqual([1,2,4,5]);
    expect(findings(text)[0]?.kind).toBe('章纲线索待核');
  });
  it('倒序、超远、否定和问句不得确认为完整匹配',()=>{
    for(const text of ['工人把纸箱搬上阁楼。\n姐妹来到旧厂。\n轮船进港。',
      '轮船进港。\n'+'风'.repeat(1500)+'\n姐妹来到旧厂。\n工人把纸箱搬上阁楼。',
      '轮船进港。\n姐妹来到旧厂。\n没有工人把纸箱搬上阁楼。',
      '轮船进港。\n姐妹来到旧厂。\n工人把纸箱搬上阁楼了吗？']){
      expect(findings(text),text.slice(0,14)).toHaveLength(1);
    }
  });
  it('重复的单词不能凑够线索',()=>{
    expect(outlineEvidence(plot,'工人。\n'.repeat(20))[0]?.passages).toBeUndefined();
  });
  it('补充材料名称时保留完整引文，否定或疑问不能跳过',()=>{
    const plan='她按规定上交门卡，申请封存原始档案。';
    const text='她按规定上交门卡，申请封存登记簿及相关原始档案。';
    expect(outlineEvidence(plan,text)[0]?.quote).toBe(text);
    for(const insert of ['但不包括','但并未处理','吗？另查','，后来丢失了']){
      expect(outlineEvidence(plan,text.replace('登记簿及相关',insert))[0]?.line).toBeUndefined();
    }
  });
});
