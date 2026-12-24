import {expect,it} from 'vitest';
import {blankPolicy,instructions,policySchema} from '../policy';
import {impacts} from './impact';

it('对白按人物与生效章独立切换，同章末条优先',()=>{
  const voice={name:'阿禾',from:1,tone:'低声',habit:'你瞧',expression:'短句'};
  const p=policySchema.parse({...blankPolicy,voices:[{...voice,from:8,tone:'迟疑'},voice,
    {...voice,from:8,tone:'坚定'},{...voice,name:'沈青',tone:'爽朗'}]});
  expect(instructions(p,0)).toBe('');
  for(let i=1;i<=20;i++){
    const prompt=instructions(p,i);
    for(const word of ['阿禾','沈青','你瞧','短句','爽朗',i<8?'低声':'坚定'])expect(prompt).toContain(word);
    expect(prompt).not.toContain(i<8?'坚定':'低声');
    expect(prompt).not.toContain('迟疑');
  }
  expect(policySchema.safeParse({...p,voices:[{...voice,name:' '}]}).success).toBe(false);
});

it('插入段落后识别改名，定位后文每个自然段，保留其余文字',()=>{
  const rows=Array.from({length:20},(_,i)=>({chapter:i+1,text:'雨夜。\n再去青石镇吧。\n青石镇的路断了。'}));
  const found=impacts('出发。\n林川去了青石镇。','天亮了。\n出发。\n林川去了白水城。',5,rows);
  expect(found).toHaveLength(30);
  expect(found[0]).toMatchObject({chapter:6,line:2,draft:'再去白水城吧。'});
  expect(found.at(-1)).toMatchObject({chapter:20,line:3,draft:'白水城的路断了。'});
});
it('单字变化保留相邻语境，避免把同字一并误替换',()=>{
 const rows=[{chapter:8,text:'他站在东门等东家的消息。'}];
 expect(impacts('守卫守在东门。','守卫守在西门。',1,rows)[0]?.draft).toBe('他站在西门等东家的消息。');
});
it('前因被移除后，即使措辞不同也能按设定找到后果且不直接替换',()=>{
  const effect='认出笔迹';
  const hits=impacts('林川取出密信。','林川烧掉密信。',2,[{chapter:18,text:'她终于认出笔迹。'}],
    [{from:2,cause:'取出密信',due:18,effect}]);
  expect(hits[0]).toMatchObject({chapter:18,line:1,draft:'她终于认出笔迹。',changes:[{old:effect,before:'取出密信'}]});
});
it('删除仅提示核对，未变和跨段不命中',()=>{
  const rows=[{chapter:3,text:'他仍记得渡口已经封锁。\n渡口已\n经封锁。'}];
  expect(impacts('渡口已经封锁。风起了。','风起了。',1,rows)).toEqual([
    expect.objectContaining({line:1,draft:rows[0]!.text.split('\n')[0]})]);
  expect(impacts('风起了。','风起了。',1,rows)).toEqual([]);
});
it('同一段的多处替换不串改，原词保留时不全局替换',()=>{
 const rows=[{chapter:4,text:'青石镇有旧书店。'}];
 expect(impacts('他住在青石镇。她经营旧书店。','他住在白水城。她经营新茶馆。',2,rows)[0]?.draft).toBe('白水城有新茶馆。');
 expect(impacts('他住在青石镇。','他住在白水城。她留在青石镇。',2,rows)).toEqual([]);
});