import {it,expect} from 'vitest';
import {pace} from './pace';
import {chapterRhythm} from './openings';

it('全章频繁短问短答才提示，独立快节奏片段不报',()=>{
  const exchange='“你去？”\n“我去。”\n“当真？”\n“嗯。”\n';
  const text=(exchange+'门口的脚步停了一会儿，又慢慢远了。\n').repeat(17);
  expect(pace([{chapter:1,text}])).toContainEqual(expect.objectContaining({kind:'短问答密集',line:1}));
  expect(pace([{chapter:1,text:exchange.repeat(3)}])).toEqual([]);
});

const rows=['城门落了锁。','阿顺进了城。','旧车没到。','车站着了火。'].map((s,i)=>({
  chapter:i+1,text:'# 第'+(i+1)+'章 雨天\n\n第二天上午，'+s
}));

it('按章号归并连续同起笔，指向原行，保留不同事件',()=>{
  expect(pace([...rows].reverse())).toEqual([
    expect.objectContaining({kind:'开篇雷同',chapter:4,line:3,detail:expect.stringContaining('第二天上午')})
  ]);
});
it('断章、两次、人物名和对白呼应都不标为连续同起笔',()=>{
  expect(pace([rows[0]!,rows[2]!,rows[3]!])).toEqual([]);
  for(const s of ['“第二天上午，','老张，',''])expect(pace(rows.map(r=>({...r,text:r.text.replace('第二天上午，',s)})))).toEqual([]);
});
it('写前只参考紧邻的两个历史开头，不泄露未来或正文',()=>{
  const guide=chapterRhythm(rows,3);
  expect(guide).toContain('第二天上午');
  expect(guide).not.toMatch(/旧车|城门|阿顺|车站|1150/);
  expect(chapterRhythm(rows,2)).not.toContain('第二天上午');
  expect(chapterRhythm(rows,3)).toContain('代价');
});
