import {it,expect} from 'vitest';
import {blankPolicy,policySchema,type Policy} from '../../policy';
import {countTokensApprox} from '../../../engine/budget/tokenize';
import {chapterPrompt,selection} from './select';

const p:Policy={...blankPolicy,aliases:[
  {name:'林川',alias:'青衣客',kind:'伪装',from:1,until:5},
  {name:'沈青',alias:'师姐',kind:'称谓',from:1}],
  knowledge:[{name:'青衣客',from:2,fact:'铜锁已开',source:''},
    {name:'沈青',from:2,fact:'渡口封闭',source:''},
    {name:'林川',from:7,fact:'水门开启',source:''}],
  relations:[{from:1,actor:'林川',target:'阿九',state:'不信任'}],
  voices:[{name:'林川',from:1,tone:'轻声',habit:'',expression:''}]};

it('根据本章化名召回本人，排除无关人物、未来和过期伪装，区分事实与参考',()=>{
  const s=chapterPrompt(p,4,'青衣客入城',[{chapter:3,text:'沈青'}]);
  for(const word of ['林川','青衣客','铜锁已开','事实约束','写作参考','轻声','不信任'])expect(s).toContain(word);
  for(const word of ['师姐','渡口封闭','水门开启'])expect(s).not.toContain(word);
  expect(chapterPrompt(p,6,'林川',[])).not.toContain('青衣客');
});
it('章纲未点名时只用最近一章末段定位，历史无关正文不参与',()=>{
  const s=chapterPrompt(p,4,'继续',[{chapter:1,get text():string{throw Error('无关章节')}},
    {chapter:3,text:'沈青'}, {chapter:6,text:'林川'}]);
  expect(s).toContain('渡口封闭');
  expect(s).not.toContain('铜锁已开');
});
it('压满预算时保留当章因果、最相关的旧线索和完整事实',()=>{
  const q:Policy={...p,graphBudget:1000,knowledge:[...p.knowledge!,...Array.from({length:200},(_,i)=>({
    from:3,name:'林川',source:'',fact:'旧线索'+i+'甲'.repeat(55)+'乙'}))],
    links:[{from:1,cause:'握住铜钥',due:4,effect:'打开暗格'}]};
  const r=selection(q,4,'林川查看铜锁已开',[{chapter:1,text:'握住铜钥'}]);
  expect(countTokensApprox(r.text)).toBeLessThanOrEqual(1000);
  expect(r.skipped).toBeGreaterThan(0);
  expect(r.text).toContain('打开暗格');
  expect(r.text).toContain('铜锁已开');
  expect(r.text.split('\n').filter(t=>t.includes('旧线索')).every(t=>t.endsWith('乙'))).toBe(true);
  expect(policySchema.safeParse({...p,graphBudget:999}).success).toBe(false);
});
it('无明确线索时只回退最近人物，保留近期重点',()=>{
  const knowledge=Array.from({length:20},(_,i)=>({name:'人物'+i,source:'',fact:'经历'+i+'。',from:i+1}));
  const msg=chapterPrompt({...blankPolicy,knowledge},21,'继续',[]);
  expect(msg).toContain('经历19。');
  expect(msg).not.toContain('经历0。');
});
it('无图谱保持空提示；严格模式不会把未到期的结果带入上下文',()=>{
  expect(chapterPrompt(blankPolicy,1,'',[])).toBe('');
  const s=chapterPrompt({...p,strict:true,links:[{from:4,cause:'埋下玉佩',due:8,effect:'秘密揭晓'}]},4,'林川',[]);
  expect(s).toContain('埋下玉佩');
  expect(s).not.toContain('秘密揭晓');
});
