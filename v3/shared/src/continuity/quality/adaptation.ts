import {missingIds} from './facts';
import {closingChecks} from './closing';
import {decisionGuide} from './recheck';
import {textProblems,numberOf} from './text';

export const fidelityGuide='逐章对照谁向谁借出或借入、谁接收、抄录、转报或没有转报，保留否定及证据的版本顺序。不得拼接不同版本的处理步骤。保留车号等识别信息、求援行动及救援结果。分清实际时刻、表盘读数和独立时标，逐字核对日期。场头只用“场1 内·地点·日”这类格式，地点用中文，场号从1连续递增。';

const wage=/(?:工钱|工资|日薪)(?:一天|每天|是|为)?[零两一二三四五六七八九十百千\d]+/;
function paidWork(source:string){
 const question=/不给钱[？?]/.exec(source);
 return !!question&&!/不给钱[。！!]/.test(source)&&wage.test(source.slice(question.index+question[0].length));
}
function deniesPayment(script:string){
 return script.split('\n').some(line=>{
  for(const m of line.matchAll(/(?:试工|干活|干一天)(?:[^？?！!。\n]{0,12}[，,])?\s*不给钱[。！!]/g)){
   const before=line.slice(0,m.index).split(/[。！？?!]/).at(-1)??'';
   if(/如果|要是|假如|倘若|听说|据说|传言|并非|不是说/.test(before))continue;
   const after=line.slice(m.index+m[0].length).trim();
   if(/^(?:我?说错了|不对|改口)[，,：:]/.test(after)&&wage.test(after.slice(0,36)))continue;
   return true;
  }
  return false;
 });
}
/** 只采信陈述。劝说、反问与被迫辞职都不能证明本人决定留下。 */
function statements(text:string){
 return text.split(/[，,。！!；;\n]/).filter(clause=>
   !/[？?]|(?:吗|么|呢)[”」"]?$|不得不|不能不|不再|并非|如果|要是|假如|没(?:有)?说过?|没有拒绝|请你|无法|不能继续|不继续/.test(clause));
}
function refusesResignation(source:string,synopsis:string){
 return statements(synopsis).some(s=>s.includes('拒绝辞职'))&&statements(source).some(s=>
   /不(?:会|肯|愿|想)?辞职|拒绝辞职|我(?:偏|就)?不辞(?:了)?[”」"]?$/.test(s));
}
function keepsJob(script:string){
 const staying=new Set<string>();
 for(const [i,line] of script.split('\n').entries()){
   // 无署名的动作行只在本行内判断，不猜测跨行指代。
   const speaker=line.trim().match(/^([\p{L}\d·]{1,12})(?:（[^）]+）)?[：:]/u)?.[1]??'#'+i;
   for(const clause of statements(line.trim())){
     if(/我(?:已经|已)?(?:决定|确定|正式)(?:辞职|离职)/.test(clause))staying.delete(speaker);
     else if(/不(?:会|肯|愿|想|打算)?(?:辞职|离职|丢工作|离开岗位)|拒绝(?:辞职|离职)|不辞(?:了)?[”」"]?$|继续(?:上班|工作)|留在.{0,8}(?:岗位|上班)|保留工作/.test(clause))
       staying.add(speaker);
   }
 }
 return staying.size>0;
}
const closingVerbs:Readonly<Record<string,RegExp>>={
 拉上:/拉(?:了|到|到了|至)?(?:上|好|紧|拢|底|顶|尽头)|往上一拉|一拉到底|拉合|合拢/,
 关上:/关(?:了)?(?:上|好|紧|严|闭)|合上|带上|掩上|闭合/,
 锁上:/上锁|落锁|锁(?:了)?(?:上|好|紧|住|死)/,
 扣上:/扣(?:了)?(?:上|好|紧|住|牢)|系好|扣合/,
 合上:/合(?:了)?(?:上|拢|起)|盖上|闭合|关上|阖上/,
 打开:/打开|推开|拉开|掀开|开启|翻开|拧开|开了|开门|开窗/,
 放下:/放(?:了)?(?:下|到|回|在|上)|搁(?:下|在|到)|置于/,
 拿起:/拿(?:了)?起|拿起来|捡起|拾起|抓起|捧起|拎起|取过|拿过/,
 戴上:/戴(?:了)?(?:上|好|在)|套上|佩戴/,
 摘下:/摘(?:了)?下|摘掉|取下|脱下|摘下来|摘去/,
};
const unrealized=/(?:没有|不曾|不肯|还没|没能|没|未|别|准备|试图|打算|想要|正要|不要|不敢|差点|不能|拒绝|忘了|不$)/;
/** 收纳动作在结尾核实物件和去向，其他动作仍要求末句印证。 */
function finalAction(source:string,synopsis:string){
 const stored=/把([\u4e00-\u9fff]{2,8})收进([\u4e00-\u9fff]{2,8})，以这(?:个|一)?动作(?:结束全书|收尾|收束)[。！\s]*$/.exec(synopsis);
 if(stored){
   const tail=source.trim().slice(-240);
   const [,item,place]=stored;
   const verb=/(?:收|放|装|揣|塞|藏)(?:了)?(?:回|进|入|到|在)/;
   const aliases=[item!.slice(-2)];
   if(/欠条|借条|字条|纸条/.test(item!))aliases.push('纸');
   if(showsAction(tail,{object:place!,verb,aliases})){
     return {cue:stored[0].split('，')[0]!,object:place!.slice(-2),aliases,verb};
   }
 }
 const cue=/(?:最后一个动作是|最后一镜是|末镜为)([^，。！？\n]{1,50})[。！\s]*$/.exec(synopsis);
 if(!cue)return;
 const action=/((拉上|关上|锁上|扣上|合上|打开|放下|拿起|戴上|摘下)(?:[\u4e00-\u9fff]{1,8}的)?([\u4e00-\u9fff]{2,5}|门|窗|锁|帽|伞|书|灯))$/.exec(cue[1]!);
 const ending=source.trimEnd().replace(/[。！]$/,'').split(/[，。！？；\n]/).at(-1)!;
 if(!action||!ending.endsWith(action[1]!))return;
 if(unrealized.test(cue[1]!.slice(0,action.index))||unrealized.test(ending.slice(0,-action[1]!.length)))return;
 return {cue:cue[1]!,object:action[3]!,verb:closingVerbs[action[2]!]!};
}
function directions(line:string){
   const stage=line.replace(/^\s*(?:特写|镜头|画面|动作|近景)[：:]/,'').replace(/“[^”]*”|「[^」]*」/g,'');
   return [stage.split(/[：:]/,1)[0]!,...Array.from(stage.matchAll(/[（(]([^）)]+)[）)]/g),m=>m[1]!)];
}
function visibleMark(source:string,synopsis:string){
 const mark=/(?:留下|画下|划出|添上)一(?:道|条|个)(?:新的?)?([红黄蓝白黑绿紫])(?:色的?)?(线|圈|点|印记|记号|标记)(?=[，。；！\s]|$)/.exec(synopsis);
 if(!mark)return;
 const pattern=new RegExp(mark[1]+'[^，。！？\\n]{0,14}'+mark[2]);
 if(pattern.test(source))return {name:mark[1]!+mark[2]!,pattern};
}
function showsAction(script:string,{object,verb,aliases}:{object:string;verb:RegExp;aliases?:string[]}){
 const last=script.split(/^场[ \t]*\d+[ \t][^\n]*/m).at(-1)??'';
 return last.split('\n').some(line=>{
   return directions(line).some(s=>s.split(/[。！？；]/).some(sentence=>{
     if(!sentence.includes(object))return false;
     return sentence.split(/[，,]/).some((clause,i,parts)=>{
       const match=verb.exec(clause);
       if(!match||unrealized.test(clause.slice(0,match.index)))return false;
       if(aliases)return clause.slice(match.index).includes(object)&&aliases.some(item=>
         clause.includes(item)||(!/[把将]/.test(clause)&&parts.slice(Math.max(0,i-2),i).join('').includes(item)));
       if(clause.includes(object))return true;
       // “捏住拉链，往上一拉”沿用前一分句的受事，另有宾语则不能借用。
       return parts[i-1]?.includes(object)&&!/[把将]/.test(clause)&&
         /^(?:了|去|来|上去|起来|了起来)?$/.test(clause.slice(match.index+match[0].length));
     });
   }));
 });
}
function reverseSide(source:string,synopsis:string){
 const quote=/背面[^。！？\n“]{0,18}“([^”\n]{5,30})”/.exec(synopsis)?.[1];
 return quote&&source.includes(quote)?quote:undefined;
}
const danceStep=/试步|迈(?:了)?步|迈出|迈开|迈[左右]脚|踏步|挪步|舞步|踩(?:着|出|错)|跳(?:起|了|着|出|上)|走(?:了|出)?(?:一|两|几)步|起舞|试跳/;
function stepEnding(source:string,plan:string){
 return /试步(?:结束全[书剧]|收束|收尾)[。！\s]*$/.test(plan)&&
   !/(?:不要|并未|没有|放弃|不能)[^。！\n]{0,12}试步/.test(plan)&&
   performedAction(source.trim().slice(-400),danceStep);
}
function performedAction(text:string,action:RegExp){
 return text.split('\n').some(line=>directions(line).some(stage=>stage.split(/[，。！？；]/).some(part=>{
   const match=action.exec(part);
   return !!match&&!unrealized.test(part.slice(0,match.index))&&!/停下|停止|收住/.test(part);
 })));
}
export function adaptationHints(source:string,synopsis=''){
 const hints=missingIds(source,synopsis).map(id=>'梗概编号'+id+'在切片未找到，保留身份待查，勿编造缺失数字');
 const end=finalAction(source,synopsis);
 if(needsBeat(source,synopsis))hints.push('末场要有跟随节奏实际敲拍的可见动作，交代谁先启动节拍。');
 const choice=decisionGuide(synopsis);
 if(choice)hints.push(choice);
 if(stepEnding(source,synopsis))hints.push('末镜用具体脚步演出试步，不用换位或对白代替。');
 if(/误以为|以为|误会/.test(synopsis))hints.push('先让人物说出或做出引发误会的事，再写回应。不要在开头提前说破用途或谜底。');
 if(/介绍给/.test(synopsis))hints.push('交代介绍的对象在场，不要对着空气介绍人物。');
 const reverse=reverseSide(source,synopsis);
 if(reverse)hints.push('拍出翻面后发现的关键原文“'+reverse+'”，不能只讲正面。');
 if(/自己选/.test(synopsis))hints.push('还原原文的选择权归属。发言人让对方选时用“你”，不要把决定留给自己。');
 if(/开场前/.test(synopsis))hints.push('区分正式开场前和已经开始，不能提前开场。');
 if(/报名|应聘/.test(synopsis))hints.push('保留谁替谁报名、是否征得同意及其后果，不能只写和解。');
 if(/过街|街对面|街对过/.test(synopsis))hints.push('店内与街对面的动作分别写在对应场头下，过街前后拆场。');
 if(/吃|交给/.test(synopsis))hints.push('先上菜后吃、先交付后使用，明确表现原文写出的动作。');
 const mark=visibleMark(source,synopsis);
 if(mark)hints.push('用可见动作拍出新增的「'+mark.name+'」，让观众看清是谁做的。');
 if(end)hints.unshift('末镜明确演出「'+end.cue+'」，用动作收住，不用口头吩咐代替。');
 if(/争着|抢着|争相/.test(synopsis)&&/承认自己|认错|揽责/.test(synopsis))
   hints.push('核对每个人自认的责任，别把“我做的”反写成指责对方。区分人物误解和最后真相，物证揭开前不让人物提前持有。');
 if(/通话|电话/.test(synopsis))hints.push('来电、接通、挂断的顺序要清楚。地点随场头切换，角色不要重复进场。');
 if(paidWork(source))hints.push('原文“不给钱？”是追问，后文明确了报酬。保留答复，不把疑问改成断言。');
 if(refusesResignation(source,synopsis))hints.push('原文和梗概都要求拒绝辞职，请让当事人明确说出要保留工作的决定。');
 if(/视频|通话/.test(source))hints.push('分清通话双方所在地点。未到场的人不能隔着屏幕递物，转场时交代到达。');
 if(/慢了?.{1,4}分钟/.test(source))hints.push('能敲响不等于准时报时，不能对独立时标再次加减钟差');
 if(/借/.test(source))hints.push('写清物主、借用者与归还者，避免“借我的”这类歧义');
 if(/报警/.test(source)&&/救生圈/.test(source))hints.push('交代报警及落水者的最终状态');
 if(/静默版/.test(source)&&/底噪/.test(source))hints.push('分别交代静默版与填入底噪的版本');
 return [...hints,...closingChecks(source,synopsis)];
}

function avoidedWord(script:string){
 for(const scene of script.split(/^场\s*\d+/gm)){
   const lines=scene.split('\n').map(s=>s.trim()).filter(Boolean);
   for(const [i,line] of lines.entries()){
     const word=/(?:谁(?:都|也)|两人都|众人都)避开(?:了)?“([^”]{2,6})”(?:这)?[两二三四五六]个字[。！]$/.exec(line)?.[1];
     if(!word||/^[^：:]{1,12}[：:]/.test(line))continue;
     for(const next of lines.slice(i+1,i+4)){
       const speech=/^[^：:]{1,12}[：:](.+)$/.exec(next)?.[1];
       if(!speech||/改口|突然|却又|还是说/.test(next))break;
       if(speech.includes(word))return word;
     }
   }
 }
}

const beat=/(?:敲|叩|拍)(?:打|着|了|出|下|击)?(?:自己(?:的)?|两下|几下|一下|膝|腿|拍子|节拍|节奏|桌|掌|手|鼓|拍)|用(?:手指|指节|指尖|手掌)在(?:膝头|膝盖|腿|桌面)上?跟(?:着|上)(?:节拍|拍子|节奏)/;
function needsBeat(source:string,plan:string){
 const end=plan.slice(-180);
 return /(?:结尾|最后一幕|末镜)[^。！？\n]{0,80}敲拍/.test(end)&&
   !/(?:不要|并未|没有|停止|不能|不再)[^。！\n]{0,12}敲拍/.test(end)&&
   performedAction(source.trimEnd().slice(-300),beat);
}
export function adaptationProblems(script:string,source:string,synopsis=''){
 const issues=[...textProblems(script),...closingChecks(source,synopsis,script)];
 const last=script.split(/^场[ \t]*\d+[ \t][^\n]*/m).at(-1)??'';
 if(needsBeat(source,synopsis)&&!performedAction(last,beat))issues.push('末场缺少跟随节奏敲拍的可见动作。');
 if(stepEnding(source,synopsis)&&!performedAction(last,danceStep))
   issues.push('梗概和原文均以试步收尾，请在末场实际演出脚下动作。');
 const opening=script.split(/(?:回到|到达|赶到|抵达).{0,8}(?:婚礼现场|宴会厅|礼堂)|(?:稍后|分钟后|小时后|正式开场)/,1)[0]!;
 if(/开场前/.test(synopsis.split(/[。！？]/)[0]!)&&/婚礼/.test(synopsis)&&
    /[：:]司仪(?:都|已经|已)开场了[，。！](?:快|赶紧|跟我|回去)/.test(opening))
   issues.push('开篇应在开场前，核对司仪是否仍在现场，勿提前宣告已经开场。');
 if(/替[^。！？\n]{1,12}报名/.test(synopsis)&&/报名/.test(source)&&/招聘|应聘/.test(source)&&
    !/报名|报了|应聘|招聘|投简历|报上名|找工作|面试/.test(script))
   issues.push('缺少替人报名的求职冲突，请交代谁做了决定、对方为何生气。');
 for(const scene of script.split(/^场[ \t]*\d+[ \t]+/m)){
   const [heading,...lines]=scene.split('\n');
   if(!heading?.startsWith('外·'))continue;
   if(lines.some(line=>/^(?:[^：:。]*。)*\s*(?:面馆|店|餐馆|屋|房间|餐厅)里[，,]/.test(line)&&
      !/透过|望向|看见|玻璃|切至|切回|画外|回忆/.test(line)))
     issues.push('外景场头下混入室内动作，请拆场或交代可见视角。');
 }
 const reverse=reverseSide(source,synopsis);
 if(reverse&&!script.replace(/[，。、“”\s]/g,'').includes(reverse.replace(/[，。、“”\s]/g,'')))
   issues.push('缺少背面揭示的关键原文“'+reverse+'”。');
 const mark=visibleMark(source,synopsis);
 if(mark&&script.includes(mark.name)&&!script.split('\n').some(line=>directions(line).some(s=>mark.pattern.test(s))))
   issues.push('对白提到「'+mark.name+'」，请用动作交代梗概指定的标记如何出现。');
 const end=finalAction(source,synopsis);
 if(end&&!showsAction(script,end))issues.push('末镜未在动作中交代「'+end.object+'」，请演出「'+end.cue+'」。');
 const avoided=avoidedWord(script);
 if(avoided)issues.push('同场动作写明众人避开「'+avoided+'」，紧接着的对白却直接说出，请统一或交代改口。');
 if(paidWork(source)&&deniesPayment(script))
   issues.push('原文已明确报酬，不要把“不给钱？”的疑问改成不给钱的断言');
 if(refusesResignation(source,synopsis)&&!keepsJob(script))
   issues.push('请明确呈现原文与梗概中拒绝辞职的决定');
 const absent=new Set(missingIds(source,synopsis));
 for(const id of missingIds(script,synopsis)){
   if(!absent.has(id))issues.push('请保留原文和梗概共同指定的编号：'+id);
 }
 for(const m of source.matchAll(/([一二三四五六七八九十\d]+)月([一二三四五六七八九十\d]+)日/g)){
   const typo=m[1]!+m[2]+'日';
   if(numberOf(typo.slice(0,-1))>31&&script.includes(typo)&&!source.includes(typo))
     issues.push('疑似漏写月份「'+typo+'」，核对原文「'+m[0]+'」');
 }
 for(const m of script.matchAll(/([零〇两一二三四五六七八九十\d]+点(?:整|[零〇两一二三四五六七八九十\d]+分))，?我(?:替[他她]|向[\u4e00-\u9fff]{1,5})?转报了/g)){
   const time=m[1]!;
   const relevant=source.split(/[。！？\n]/).filter(s=>s.includes(time));
   if(relevant.some(s=>/转抄单|补.{0,2}摘要/.test(s))&&!relevant.some(s=>s.includes('转报')))
     issues.push(time+'原文为转抄或补摘要，缺少「'+m[0]+'」的依据，请保留接收与转报的区别');
 }
 if(/(?:钟|表)[^。！？\n]{0,10}慢了?.{1,4}分钟/.test(source)&&/(?:当时|当晚|那晚|当夜).{0,10}(?:还)?能准时(?:敲响|报时)/.test(script)&&!source.includes('准时敲响'))
   issues.push('原文存在慢钟，核对能敲响与准时敲响的区别');
 if(/静默版/.test(source)&&/底噪/.test(source)&&/两版|两个版本/.test(script)&&/底噪/.test(script)&&!/静默|静音|留白|无声|空白/.test(script))
   issues.push('请分别说明静默版和补底噪版，避免合并处理步骤');
 if(/独立时标/.test(source)&&/独立时标/.test(script)&&/(?:把|将)(?:慢钟|表盘)(?:读数|时间)(?:又|再次|重复)加/.test(script)&&!/(?:慢钟|表盘)(?:读数|时间)(?:又|再次|重复)加/.test(source))
   issues.push('请对照原文确认重复校正的对象是独立时标还是慢钟读数');
 if(/报警/.test(source)&&/救生圈/.test(source)&&/救生圈/.test(script)&&!/报警|报案|求援|求救|救上|获救|上岸|救回/.test(script))
   issues.push('原文有报警及救援结果，剧本只交代救援动作，请补足结果');
 if(/是[^，。\n]{1,8}借我的/.test(script)&&/借走|借出|借给|借用/.test(source))
   issues.push('请按原文把“借我的”改为明确的借入或借出方向');
 return [...new Set(issues)];
}
