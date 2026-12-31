import {it,expect} from 'vitest';
import {draftProblems} from '../draft';
import {verifiedIssues} from '../verdict';
import {deadlineHints,revisionRisks,reviewHints,roleNames} from './facts';
import {adaptationProblems} from './adaptation';

it('只检查明确钟差，支持跨日、快钟与中文时分',()=>{
 expect(draftProblems('船钟慢七分钟。从一点五十三分校正到两点零七分。').join()).toContain('时差');
 for(const s of ['慢七分钟。从二十三点五十三分校正到零点整。','快七分钟，从两点零七分校正到两点整。','从一点五十三分到两点零七分。','“他说，\n“以后再说。”','他用 English 和 USB。','连续八十六日。'])
   expect(draftProblems(s)).toEqual([]);
});
it('识别残留外文、断开的引号和异常日期',()=>{
 for(const s of ['江港 investigative 询问室','“走吧。”她说，“她转身离开。\n车开远了。','四月三十一日到达。'])
   expect(draftProblems(s).length).toBeGreaterThan(0);
});
it('修订保护同一语境的日期、金额、姓名，允许等值改写',()=>{
 expect(revisionRisks('日期是八月十九日。金额为一百元。林诚签收。','日期是八月十八日。金额为二百元。林城签收。',['林诚'])).toHaveLength(3);
 expect(revisionRisks('日期是八月十九日。','日期是8月19日。',[])).toEqual([]);
});
it('把模糊代词和缺失编号交给复核',()=>{
 expect(reviewHints('林宁赶到。听完后，他先离开。','核实四五六车牌',[{name:'林宁',state:'女，调查员'}]).length).toBe(2);
});
it('缺修法仍核验引文',()=>{
 const raw=JSON.stringify({plot:true,characters:true,continuity:true,instructions:false,issues:[{scope:'single',issue:'异常字符',evidence:'错字在这里'}]});
 expect(verifiedIssues(raw,'错字在这里',[],true)[0]).toContain('最小');
 expect(()=>verifiedIssues(raw,'无此内容',[],true)).toThrow();
});
it('改编不能把接收改成转报，保留否定、不同时间及原文已有转报',()=>{
 const src='两点整转抄单送来，我补了摘要。';
 const script='甲：两点整，我替他转报了异常。';
 expect(adaptationProblems(script,src).join()).toContain('转报');
 for(const text of ['甲：两点整，我没有转报。','甲：三点整，我转报了异常。'])
   expect(adaptationProblems(text,src)).toEqual([]);
 expect(adaptationProblems(script,src+'两点整我转报了异常。')).toEqual([]);
 expect(adaptationProblems('甲：八十六日装货。','八月十六日装货。').length).toBe(1);
});
it('仅在已核实的对照中允许修订更换数值，修法本身不算依据',()=>{
 const old='票价为二百元。',next='票价为三百元。';
 expect(revisionRisks(old,next,[],['金额。证据：票价为二百元。修法：改为三百元'])).toHaveLength(1);
 expect(revisionRisks(old,next,[],['金额。证据：票价为二百元。对照：票价为三百元。修法：恢复'])).toEqual([]);
});
it('同姓不同人、对白内谈论他人、术语与多个角色不应自动改名',()=>{
 const people=[{name:'宋雨',state:'女，记者'}];
 expect(reviewHints('宋雨说：“我去问了他，他走了。”\n宋风的手表。\n宋风的车。','宋雨去采访',people,'',['宋雨','宋风'])).toEqual([]);
 expect(draftProblems('他写下英文 computer。')).toEqual([]);
 const plans=[{plot:'司机张林向报社说明事实。'}];
 expect(roleNames('司机答应出面。',plans).join()).toContain('张林');
 expect(roleNames('司机答应出面。',[...plans,{plot:'司机陈海将车开走。'}])).toEqual([]);
});
it('不要求虚构缺失编号，按原文保留多版音频差异',()=>{
 expect(adaptationProblems('车辆出现。','只看见车辆。','确认六七八车牌')).toEqual([]);
 expect(adaptationProblems('车辆出现。','车牌678。','确认六七八车牌')).toHaveLength(1);
 expect(adaptationProblems('第一份留白，第二份补底噪，两版都在。','静默版与底噪版。')).toEqual([]);
 expect(adaptationProblems('两版都是补底噪。','静默版与底噪版。')).toHaveLength(1);
});
it('识别中文标点后的孤立外文残片，不误报英语原句、款号、文件名或标注的术语',()=>{
 for(const line of ['他握着笔； farther 的一张桌下是鞋。','磨坊很静。 stones在她脚边。','河面很暗，silently 漂过来。'])
   expect(draftProblems(line).join()).toContain('混入外文');
 for(const line of ['她说：“stones in the river.”','示例：stones.txt','型号：STONES-6。','单词 stones 的含义是石头。','英文：stones，中文：石头。'])
   expect(draftProblems(line)).toEqual([]);
});
it('跨章截止日期提示区分预约和进入当天，不强迫同日分章改稿',()=>{
 const plans=[{index:8,plot:'月底进行决赛。'}];
 expect(deadlineHints('月底当天上午八点，她已经到了会场。',2,plans)).toHaveLength(1);
 for(const text of ['“月底当天上午八点，记得过来。”','月底当天上午八点，她会在现场等人。','她定在月底进行决赛。'])
   expect(deadlineHints(text,2,plans)).toEqual([]);
 expect(deadlineHints('月底当天，她来了。',7,plans)).toEqual([]);
});
it('句首已经换人时不沿用段首人物性别，未换人仍提示',()=>{
 const people=[{name:'林青',state:'男，编辑'},{name:'唐宁',state:'女，作者'}];
 expect(reviewHints('林青放下笔。唐宁接过稿子。看完后，她笑了。','',people)).toEqual([]);
 expect(reviewHints('林青放下笔。看完后，她笑了。','',people).join()).toContain('林青');
});
