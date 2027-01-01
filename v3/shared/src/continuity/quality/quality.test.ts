import {it,expect} from 'vitest';
import {draftProblems,continuityGuide} from '../draft';
import {verifiedIssues} from '../verdict';
import {deadlineHints,revisionRisks,reviewHints,roleNames} from './facts';
import {adaptationProblems} from './adaptation';
import {scan,reviewWindow} from '../../manuscript/inspect';

it('相邻段落重复拆卸同一部件只提醒复核，排除重新安装和不同物件',()=>{
 const check=(s:string)=>reviewHints(s,'',[]).join('');
 const first='她先解下腰带，再拆护腕。';
 expect(check(first+'\n腰带最后从腰间解下。')).toContain('重复拆卸');
 expect(check(first+'又把腰带系好。腰带最后从腰间解下。')).toBe('');
 expect(check(first+'护腕最后从手上解下。')).toBe('');
 expect(check(first+'另一条腰带最后从腰间解下。')).toBe('');
});
it('接过单据又由另一人连同道具重递时检查交接，明确归还后不提示',()=>{
 const check=(s:string)=>reviewHints(s,'',[]).join('');
 const start='部长伸手接过那张纸，低头核对登记表。';
 const end='小江捡起笔，将笔连同登记表一起递出去。';
 expect(check(start+end)).toContain('归还');
 expect(check(start+'部长把登记表还给小江。'+end)).toBe('');
 expect(check(start+'小江将笔连同借条递出去。')).toBe('');
 expect(check('慢钟慢五分钟。她把快钟拨回原位。')).toContain('同一座钟');
 expect(check('慢钟慢五分钟。她把慢钟拨回原位。')).toBe('');
});

it('专项核对只按剧情开启，演出延长和普通钟点不引入校时道具',()=>{
 expect(continuityGuide('演出延长二十分钟，七点开场。')).not.toMatch(/慢钟|快钟|时标|台阶|第二天/);
 expect(continuityGuide('钟面比标准时间慢四分钟。')).toContain('慢钟加');
 expect(continuityGuide('她从地下室沿台阶回到一楼。')).toContain('行进方向');
 expect(continuityGuide('事故后第二天。')).toContain('加两天');
});

it('核对自称、重复字和同场时长，不把转述或两件事直接判成冲突',()=>{
 const hints=(s:string)=>reviewHints(s,'',[],'',['周安']).join('');
 expect(hints('“我和周安刚到。”周安说。')).toContain('说话人');
 expect(hints('“我和周安刚到。”周安的同事说。')).toBe('');
 expect(hints('“戏看一半半就走了。”\n“我陪他看完了。”')).toContain('一半半');
 expect(hints('“戏看了一半就走了。”\n“我陪他看完了。”')).toContain('时长');
 expect(hints('“一半，半碗就够。”')).toBe('');
});

it('多次夹在汉字中的斜杠指令提示核对，单个路径和技术原话不拦',()=>{
 expect(draftProblems('他推/goto开门往/gout外走/goto去。').join()).toContain('混入外文');
 expect(draftProblems('他输入命令/goto开始。')).toEqual([]);
 expect(draftProblems('她把文件放到/home/user/test目录。')).toEqual([]);
});

it('续写时核对通话已经结束却仍在计时，排除重新接通和未断线',()=>{
 const call=(s:string)=>reviewHints(s,'',[]).join('');
 expect(call('电话已经断了。她放下手机。\n通话时间还在跳。')).toContain('是否同一通电话');
 expect(call('电话已经断了。她重新拨通。通话时间还在跳。')).toBe('');
 expect(call('电话还没断。通话时间还在跳。')).toBe('');
});

it('给复核提供回忆时的年龄和条件回答线索，不把猜测直接算错',()=>{
 const plot='姐弟核对十二年前的事。';
 const hints=reviewHints('“我十岁那年。”\n“要是他说不来呢？”\n“你就接他来。”',plot,[],'宋心30岁，宋南二十五岁。',['宋心','宋南']);
 expect(hints.join()).toContain('宋心约18岁');
 expect(hints.join()).toContain('宋南约13岁');
 expect(hints.join()).toContain('你就接他来');
 expect(reviewHints('“我十岁那年。”',plot,[],'宋心30岁，宋南二十五岁。',[])).toEqual([]);
 expect(reviewHints('墙上的钟停了。',plot,[],'宋心30岁。',['宋心'])).toEqual([]);
});

it('改编不把工钱疑问写成断言，不漏掉原文和梗概共有的拒绝',()=>{
 const source='“干一天，不给钱？”“工钱一天八十。”她答：“我不辞职。”';
 const summary='她拒绝辞职。';
 const conflict='她：你不跟我走？\n师傅：试工一天，不给钱。\n学徒：一天八十。';
 expect(adaptationProblems(conflict,source,summary).join()).toContain('疑问');
 expect(adaptationProblems(conflict,source,summary).join()).toContain('辞职');
 expect(adaptationProblems('学徒：不给钱？\n师傅：八十。\n她：我不离职。',source,summary)).toEqual([]);
 expect(adaptationProblems(conflict,'师傅：试工不给钱。后来改为工钱一天八十。')).toEqual([]);
 expect(adaptationProblems('她：我去问问。','她提出辞职。',summary)).toEqual([]);
});

it('区分决定留用与继续试工，明确落实、计划阶段和否定句不报',()=>{
 const plot='店主决定聘用学徒。';
 const text='“决定让他继续试工。”';
 expect(reviewHints(text,plot,[]).join()).toContain('继续试工');
 expect(scan([{text,plot,chapter:1}],4000).some(f=>f.kind==='结果待核')).toBe(true);
 expect(reviewHints(text+'到了下午，他决定正式聘用学徒。',plot,[])).toEqual([]);
 for(const other of ['店主尚未决定聘用谁。','他还在考虑是否聘用。','店主决定不聘用。'])
   expect(reviewHints(text,other,[])).toEqual([]);
 expect(reviewHints('她说先别签，等见面再签。','双方正式签约。',[]).join()).toContain('再签');
});

it('章纲来电方与正文冲突时两端提示核查，不按相似词直接认定已落实',()=>{
 const plot='一个年轻人用视频打来，她看见空柜。';
 const text='来电人是林叔。她接通视频，看见空柜。';
 expect(reviewHints(text,plot,[]).join()).toContain('来电人是林叔');
 expect(scan([{chapter:1,text,plot}],4000).some(i=>i.kind==='行动者待核')).toBe(true);
 expect(reviewHints(text,'林叔用视频打来。',[])).toEqual([]);
 expect(reviewHints('来电人是林叔。后来来电人是小李。',plot,[])).toEqual([]);
});
it('全书体检手动复核按章号取目标章与最近两章，排除未来且不动存储顺序',()=>{
 const rows=[4,2,1,5,3].map(chapter=>({chapter,text:String(chapter)}));
 expect(reviewWindow(rows,4).map(r=>r.chapter)).toEqual([2,3,4]);
 expect(rows[0]!.chapter).toBe(4);
});

it('状态疑点只交复核，排除放下物件和再次启程',()=>{
 const held='掌心里躺着一张船票。她盯着他空空的手掌。';
 const moving='车已到站。列车仍在隧道里行驶。';
 expect(reviewHints(held,'',[]).join()).toContain('手中物件');
 expect(reviewHints(moving,'',[]).join()).toContain('行程');
 expect(reviewHints(held.replace('她盯着','他收起船票。她盯着')+moving.replace('列车','再次发车后，列车'),'',[])).toEqual([]);
 expect(draftProblems(held+moving)).toEqual([]);
});

it('拦截正文里的写作自我纠正，保留用户服务情节',()=>{
 expect(draftProblems('地上有六枚鞋印。不对，用户要求不自行统计。地上有鞋印。').join()).toContain('指令');
 expect(draftProblems('不对，用户要求周五修好。')).toEqual([]);
 expect(draftProblems('“不对，用户要求不自行统计。”他读着工单。')).toEqual([]);
});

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
 expect(draftProblems('林姐.setter他一眼。').join()).toContain('混入外文');
 for(const line of ['把报告.markdown发给我。','她拿起登记表.xlsx看了看。','示例.setter方法','他谈到对象.setter属性。'])
   expect(draftProblems(line)).toEqual([]);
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
it('开演倒计时与明确时刻差异较大才复核，排除改期和已过场',()=>{
 const check=(s:string)=>reviewHints(s,'',[]).join('');
 expect(check('九点还有一场。八点十二分，他放下包。广播说三分钟后开演。')).toContain('倒计时');
 expect(check('九点还有一场。八点五十七分，他放下包。广播说三分钟后开演。')).toBe('');
 expect(check('九点开场。八点十二分，临时提前。三分钟后开场。')).toBe('');
 expect(check('九点开场。八点十二分。一小时后，广播说三分钟后开演。')).toBe('');
});
it('未登记人物的职称在下一句重复出现时不强判为段首人物',()=>{
 const cast=[{name:'唐宁',state:'女，作者'}];
 expect(reviewHints('唐宁听见陈主任咳嗽。主任的耳机响了，他按住耳机。','',cast)).toEqual([]);
 expect(reviewHints('唐宁听见陈主任咳嗽。唐宁拿起笔，他写下名字。','',cast).join()).toContain('指代');
});
it('前句已引入另一代词时不跨句强行归给段首，重新点名仍核对',()=>{
 const people=[{name:'唐宁',state:'女，作者'}];
 expect(reviewHints('唐宁烦他爱挑剔。饭刚端上桌，他说菜咸。','',people)).toEqual([]);
 expect(reviewHints('唐宁烦他爱挑剔。唐宁走到门边，他又折返。','',people).join()).toContain('指代');
});
it('句首已经换人时不沿用段首人物性别，未换人仍提示',()=>{
 const people=[{name:'林青',state:'男，编辑'},{name:'唐宁',state:'女，作者'}];
 expect(reviewHints('林青放下笔。唐宁接过稿子。看完后，她笑了。','',people)).toEqual([]);
 expect(reviewHints('林青放下笔。看完后，她笑了。','',people).join()).toContain('林青');
});

const cast=[{name:'唐宁',state:'女，作者'},{name:'林青',state:'男，编辑'}];
it('听完两人汇报后延续段首主语，汇报人不是后句的当然主语',()=>{
  expect(reviewHints('唐宁赶到车站。听完陈江和林青的汇报后，他先让人去取票。','',cast).join()).toContain('指代');
  expect(reviewHints('唐宁赶到车站。林青听完陈江和刘松的汇报后，他先让人去取票。','',cast)).toEqual([]);
  expect(reviewHints('唐宁赶到车站。听完陈江和林青的汇报后，他先让她坐下。','',cast)).toEqual([]);
});
it('代词前出现另一位人物时不猜主语，仍检查同段后续明确的错指',()=>{
  for(const line of ['唐宁先看见林青的袖口。片刻后，他走进来。','唐宁回到店里，林青靠在门边，他手里是一本书。']){
    expect(reviewHints(line,'',cast)).toEqual([]);
  }
  expect(reviewHints('唐宁推门，林青站在一旁，他抬头。唐宁拿起笔，他写下名字。','',cast).join()).toContain('指代');
  expect(reviewHints('唐宁赶到。看完信，他离开了。','',cast).join()).toContain('唐宁');
});
it('同一句出现两方代词或已指明动作对象时，不强行把代词归给段首人物',()=>{
  for(const line of ['唐宁碰掉了杯子。杯子落下时，他伸手替她接住。',
    '林青低头。等他坐稳，她才开口。','唐宁想起他第一次练琴。老师让他先试试，他看了半天。']){
    expect(reviewHints(line,'',cast)).toEqual([]);
  }
  expect(reviewHints('唐宁站在门口，他往前走了两步。','',cast).join()).toContain('指代');
});
it('按上下文识别亲属称谓，不把相反性别或相似字误作新指代对象',()=>{
  expect(reviewHints('唐宁记起弟弟说的话。隔着窗户，他还在朝人挥手。','',cast)).toEqual([]);
  expect(reviewHints('林青记起姐姐说的话。隔着窗户，她还在朝人挥手。','',cast)).toEqual([]);
  for(const text of ['唐宁想起姐姐。片刻后，他收笔。','唐宁放下其他文件，他收笔。']){
    expect(reviewHints(text,'',cast).join()).toContain('指代');
  }
});
it('签名后直引已知姓名时核对字数，排除呼唤、无签名背景和较长对白',()=>{
  const text='落款处签了名。\n林青看着那三个字。\n“唐宁。”';
  expect(reviewHints(text,'',cast).join()).toContain('姓名字数');
  for(const other of [text.replace('三个','两个'),text.replace('落款处签了名。',''),text.replace('唐宁。','唐宁，你来。'),text.replace('唐宁','陈先生')])
    expect(reviewHints(other,'',cast)).toEqual([]);
  expect(draftProblems(text)).toEqual([]);
});
it('同处姓名从两个字变成三个字只提示，需要明确姓名且中间未换物',()=>{
  const text='姓名栏里写着两个字：唐宁。她摸过线头，盯着内侧那三个字。';
  expect(reviewHints(text,'',cast).join()).toContain('姓名字数');
  for(const other of [text.replace('三个','两个'),text.replace('姓名栏','公告栏'),text.replace('她摸过线头','她翻开另一本册子')])
    expect(reviewHints(other,'',cast)).toEqual([]);
});
it('单人同侧肢体数量异常仅作提示，避免误判成双物件、多人动作和特殊设定',()=>{
  const line='林青把两只左手都抬起来。';
  expect(reviewHints(line,'',cast).join()).toContain('同侧');
  expect(draftProblems(line)).toEqual([]);
  for(const other of ['林青把两只左手套都抬起来。','林青和唐宁把两只左手抬起来。','林青把两只手都抬起来。','林青把两只左手模型放下。'])
    expect(reviewHints(other,'',cast)).toEqual([]);
  expect(reviewHints(line,'',cast,'林青天生有四只手。')).toEqual([]);
});
it('单张纸与多张表纸需要核对先后，出现新表或明确两联时不提示',()=>{
  const line='柜台上只有半张申请。那两张表纸还在原处。';
  const plan='她翻过半张申请。';
  expect(reviewHints(line,plan,cast).join()).toContain('纸张数量');
  for(const extra of ['她又取出一张新表。','两联已被拆开。','他拿出了另一张。']){
    expect(reviewHints(line.replace('那两张',extra+'那两张'),plan,cast)).toEqual([]);
  }
});
