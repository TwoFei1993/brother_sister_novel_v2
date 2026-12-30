import {source,model} from './channel.mts';
import {readFile,writeFile,cp,mkdir,access} from 'node:fs/promises';
import {join} from 'node:path';
import {DEFAULT_TARGET_CHAPTER_WORDS as target,defaultNovelSettings,WorkSchema,type ChapterOutlineItem} from '@shared/work';
import {blankPolicy} from '@shared/manuscript/policy';
import {OUTLINE_DIRECTIVE} from '@shared/hooks/generation-flow';
import type {WorldbookAsset} from '@shared/worldbook';
import type {Message} from '@shared/message';
import {scan} from '@shared/manuscript/inspect';
import {orchestrateNovelChapters} from '../../../server/src/services/novel-gen/orchestrate';
import {readAll} from '../../../server/src/storage/jsonl';
const workId='fog-harbor';
const prefs={source,model,maxContext:65536,maxTokens:8192,temperature:0.45,thinking:false,semanticReview:true};
export async function run(dir:string,temp:string,mode:string){
 const external=['draft','redraft','sample'].includes(mode);
 if(external)prefs.semanticReview=false;
 const file=join(temp,'works',workId);
 const outlines:ChapterOutlineItem[]=(await readFile(join(dir,'outline.txt'),'utf8')).trim().split(/\r?\n/).filter(x=>x.includes('|')).map(x=>{
 const [n,title,plot]=x.split('|').map(s=>s.trim());return {index:Number(n),title,plot};
 });
 if(outlines.length!==30||outlines.some((a,i)=>a.index!==i+1||!a.plot||!a.title))throw Error('章纲格式问题');
 const state=join(dir,'state');
 if(mode!=='plan')for(const sub of ['works','worldbooks']){
   if(await access(join(state,sub)).then(()=>true,()=>false))await cp(join(state,sub),join(temp,sub),{recursive:true});
 }
 const rows=()=>readAll<Message>(join(file,'messages.jsonl'));
 if(mode==='drama'){
   const chapters=await rows();
   if(chapters.some(m=>m.swipes[m.swipeId].review?.status!=='model'))throw Error('缺少模型审核');
   const {adapt}=await import('./adapt.mts');return adapt(dir,chapters,outlines);
 }
 if(!await access(join(file,'work.json')).then(()=>true,()=>false)){
 const setting='现代现实悬疑。钟衡，28岁，修表师，谨慎，擅看机械痕迹。妹妹钟岚，24岁，港口档案员，善核对档案，独立行动。纯兄妹亲情。地点为虚构的临江港。';
 const work=WorkSchema.parse({id:workId,revision:1,title:'雾港校时簿',mode:'novel',genre:'custom',
 characterIds:[],worldbookIds:['port'],itemIds:[],factionIds:[],presetId:'',regexScriptIds:[],voiceMap:{},createdAt:Date.now(),updatedAt:Date.now(),
 settings:{...defaultNovelSettings,genre:'custom',subGenre:'',customGenre:'现实悬疑',customSubGenre:'港口旧案',brotherAge:28,sisterAge:24,
 backgroundNote:setting,coreConflict:'钟家兄妹追查沉船冤案，还原事故真相。',storyTones:['深度烧脑'],targetChapterWords:target,desiredChapterCount:30,outlineChapterCount:30,chapterOutlines:outlines,

 writingPolicy:{...blankPolicy,graphExtract:true,strict:true}}});
 const wb:WorldbookAsset={id:'port',name:'临江港',raw:{entries:{'0':{uid:0,key:['临江港'],constant:true,enabled:true,content:setting+'港务档案的防伪标记是铅封上的六瓣梅，只有情节需要时才提及。'}}}};
 await mkdir(file,{recursive:true});await mkdir(join(temp,'worldbooks'),{recursive:true});
 await writeFile(join(temp,'worldbooks/port.json'),JSON.stringify(wb));
 await writeFile(join(file,'work.json'),JSON.stringify(work));
 }
 const config=WorkSchema.parse(JSON.parse(await readFile(join(file,'work.json'),'utf8')));
 if(mode==='website'){
   config.settings.pinnedState='钟衡28岁，修表师，店在临江港老街。妹妹钟岚24岁，港务档案员，擅长程序取证。亲兄妹。父亲钟远是值班员，病故三年，母亲健在。十年前八月十七日凌晨发生白鹭号沉船事故，钟远被认定迟报。不编死伤数。父亲留下的铜壳机械船钟就是当年值班室唯一旧钟。机芯始终完整保留，夹层在背板与机芯之间。事故当夜能敲响，事后才停摆，现今铅封编号被磨，时针指二、分针指十二。妹妹亲手取出铜哨，铜哨刻汉字七。今秋，不写具体年份或当下日历。';
   config.settings.writingPolicy!.factRules=[
     {from:1,until:1,forbid:'物品已经过世',replacement:'寄存人已经过世',reason:'去世的是寄存人钟远，物品仍在。'},
     {from:22,until:22,forbid:'但有一点先说清。两声短哨',replacement:'我先前只说上了小拖轮，没敢说后来又从拖轮爬上白鹭号，没获授权就进了驾驶台。怕担责，我还瞒了吹哨的事。两声短哨',reason:'何冬上小拖轮后才登上白鹭号，此前只交代了前半段。'},
     {from:22,until:22,forbid:'铜哨便暂放在值班室。',replacement:'哨子留在值班室，事后他还我一次，又取回保管。',reason:'钟远临时借用铜哨，事后还给何冬，随后再次取回保管。'},     {from:21,until:21,forbid:'那两下钟声不是两点零七分才响，更不可能',replacement:'那两下钟声确实在两点零七分响起，不可能',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:22,until:22,forbid:'又问钟远交给我',replacement:'接着交给我',reason:'何冬本人作证，钟远在岸上吹哨，船上听见。'},
     {from:22,until:22,forbid:'让我先给何冬带句话',replacement:'让我先给船长带句话',reason:'何冬本人作证，钟远在岸上吹哨，船上听见。'},
     {from:22,until:22,forbid:'但声音从白鹭号上传出来，不是在港岸直接吹',replacement:'声音从岸上传到白鹭号，不是船上的人吹的',reason:'何冬本人作证，钟远在岸上吹哨，船上听见。'},
     {from:23,until:23,forbid:'事故发生在凌晨两点零七分',replacement:'你们说我凌晨两点零七分签收预警',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:27,forbid:'两点零六分四十三秒，港内背景声忽然安静下来。十七秒将尽时，先响起一声短促的金属哨音',replacement:'两点零七分整，值班室的旧钟敲了两下',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:27,forbid:'右前方有一艘驳船，识别灯未亮。那艘驳船没有航行灯，有缆和绞盘。请转引航台。白鹭过外锚再报',replacement:'右前方有无灯驳船，请转引航台，减速停车',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:27,forbid:'两点零七分零四秒，旧钟的报时声标跟着进入母带。旧钟的报时由值班室线路接入，一共两下。',replacement:'十七秒将尽，传声筒里响起两声短哨，接着他又喊了一遍预警。',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:27,forbid:'十七秒处那段',replacement:'那十七秒的',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:27,forbid:'原先大家听见的，是十七秒空白后先出现短哨，随后才出现预警人声',replacement:'原先大家听见的，是空白尽头留下的短哨，随后才是第二遍预警',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'两点零六分四十三秒的位置标着金属哨声和钟远开始发出的预警，两点零七分零四秒的位置标着旧钟的两下钟声',replacement:'两点零七分的位置标着旧钟的两下钟声，紧接着就是钟远的预警',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'旧钟的钟声随后才响。预警时间不能因为钟声晚到而改成两点零七分零四秒以后',replacement:'紧接着旧钟的第二声。不能再把这个时间往后推七分钟',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'短促的金属哨声后，钟远急促的预警进入录音；两点零七分零四秒，旧钟的两下钟声紧随而至',replacement:'两点零七分，旧钟敲了两下，钟远急促的预警紧随而至',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'两点零六分四十三秒，钟远开始发出预警；两点零七分零四秒，旧钟敲响',replacement:'两点零七分，旧钟敲响，钟远随即发出预警',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'母带里那十七秒也被人剪过',replacement:'私人备份里那十七秒也被人剪过',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'父值班簿',replacement:'父亲的值班簿',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:28,until:28,forbid:'我是在那个时段收到预警的',replacement:'我是在那个时段听到两声短哨的',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:30,forbid:'两点零六分四十三秒',replacement:'两点零七分',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:27,until:30,forbid:'两点零七分零四秒',replacement:'两点零七分',reason:'两点零七分慢钟响，随即预警，罗峻压下后钟远吹哨重复预警，两点十分碰撞。原始母带完整。'},
     {from:13,until:13,forbid:'纸还在里面过',replacement:'这张纸确实藏在表盒里',reason:'明确原页发现位置。'},
     {from:19,until:19,forbid:'十七章检验',replacement:'上次检验',reason:'人物对白不可提到章节编号。'},
     {from:19,until:19,forbid:'没有亲眼看见。',reason:'陶青明确承认是她自己受罗峻胁迫，于八月十六日晚亲手把旧钟拨慢七分钟。不能说是罗峻亲自动钟。'},
     {from:25,until:25,forbid:'这一章能写的结果',replacement:'当天的核验结果',reason:'人物不可提到章节编号。'},
     {from:27,until:27,forbid:'可直到现在，调查也没有确认是谁动过它',replacement:'陶青也已承认是她受罗峻胁迫拨慢了钟',reason:'区分第19章证词与本章录音能单独证明的事实。'},
     {from:28,until:28,forbid:'至于当年为什么拨慢七分钟、谁让他这样做，现有证据还没有查清，我不替谁补答案',replacement:'事故前是罗峻逼我把钟拨慢七分钟，想拖延巡查。这是两件事，我都认',reason:'陶青第19章已经承认动钟，应区分拨慢与停钟。'},
     {from:17,until:17,forbid:'两根指针与正常指向两点并不相符',replacement:'钟面读数是两点整，轴套压痕却不正常',reason:'时针指二、分针指十二正是两点整，异常在轴套。'},
     {from:30,forbid:'罗峻当年停住它的时候',replacement:'陶青当年停住它的时候',reason:'停钟人是陶青。'},
     {from:30,forbid:'十年来没有人再动过它',replacement:'移交前后，钟面读数一直没变',reason:'停摆之后曾经开盖核验，并非十年无人动过。'},
     {from:30,forbid:'时针与分针正正压在十二上',replacement:'时针稳稳指向十，分针正好压在十二上',reason:'纪念馆十点开馆，船钟修复后自行准点敲响十下，不用外置机构代敲。'},
     {from:28,forbid:'寄送未遂',reason:'陶青事后在旧库将船钟停在两点，磨去铅封编号。寄出了整只船钟，第一章钟衡已签收，钟岚从夹层取出铜哨，第16章交接。'},
     {from:5,forbid:'十九秒',replacement:'十七秒',reason:'陶青的私人录音中异常静音为十七秒。'},
     {from:6,forbid:'方周。以前大家都叫我方舟师傅，名字反而没人问。',replacement:'方舟。以前大家都叫我方师傅。',reason:'修船工本名就是方舟。'},
     {from:6,forbid:'方周',replacement:'方舟',reason:'修船工姓名为方舟，不设同音别名。'}
   ];
   config.settings.writingPolicy!.people=[
     {name:'钟衡',from:3,state:'修表师，依据母亲亲历证明，当夜她在两点前已开始录音，现场只有此船钟能报时，母亲当场辨认声源和录音来源。核时仅用母亲留存的同一段事故当夜电台与现场钟声录音，电台两点整报时，间隔严格等于420秒整，七分钟后船钟才敲两次。两点零七分整，不可多一秒或少一秒。只能证明慢七分钟，不能据此确定预警时刻。',known:'',unknown:''},
     {name:'陶青',from:4,state:'女，十年前事故时在岗接警，现已退休。陶青是寄信人，钟远是收件人，信件寄给钟远被退回陶青手中。',known:'',unknown:''},
     {name:'方舟',from:6,state:'修船工，男性，方舟是本名，认识何冬。',known:'',unknown:''},
     {name:'何冬',from:7,state:'白鹭号引航员，男性，活着。',known:'',unknown:''},
     {name:'罗峻',from:9,state:'当年为旧港务公司副经理，男性。',known:'',unknown:''},
     {name:'沈遥',from:16,state:'女，调查员',known:'',unknown:''},
     {name:'陶青',from:19,state:'现已退休。事故前受罗峻胁迫，自己把值班旧钟拨慢七分钟并割页，已经作证承认；陶青没有删录音。',known:'',unknown:''},
     {name:'陶青',from:28,state:'事故前拨慢七分钟与事后停钟是两件事。陶青事后将钟远寄存旧库的船钟停在两点、磨去铅封编号，匿名寄给钟衡，第一章钟衡已收到整只钟。',known:'',unknown:''},
     {name:'钟衡',from:28,state:'演示误算：原调查把来自独立时标的真实两点零七分预警当成慢钟读数，重复加七分钟，误判为两点十四分。实际电台两点整，七分钟后慢钟才响，两点零七分预警，两点十分碰撞，接收端未转发。陶青事后停钟磨封不是产生七分钟差的原因。铜哨和原页仍由沈遥封存。',known:'',unknown:''},
     {name:'钟岚',from:21,state:'档案员，已获准跟随调查',known:'原调查把实际两点零七的预警误当成慢钟记录的两点零七，再加七分钟，算成两点十四，独立时标证明错误。',unknown:''}
   ];
 }
 config.settings.chapterOutlines=outlines; config.settings.authorNote='兄妹亲情，第三人称现实悬疑。写清本章核心行动者、动作和结果，禁止提前揭秘或引入需另行侦查的支线。允许铺垫、日常细节和人物合理反应。节奏紧凑，单章只写一个核心事件，正文目标4000字，限3000至5000字，不要沿用前文大量单行短句的排版。以对白和动作推动剧情。不要复述上一章末尾的对话，少写反复查看、转身、停顿的动作，收在本章最后一个事件及其直接反应。第30章彻底完结。';
 await writeFile(join(file,'work.json'),JSON.stringify(WorkSchema.parse(config)));
 if(config.settings.targetChapterWords!==target)throw Error('验收库章长不匹配');
 if(mode==='plan'){
   console.log('章纲',outlines.length,'目标',config.settings.targetChapterWords,'模型',prefs.model,'审核开启',prefs.semanticReview);
   return;
 }
 if(mode==='website'){
   const {site}=await import('../website/site.mts');
   return site({dir,temp,workId,config,prefs,rows,outlines});
 }
 const existing=await rows();
 if(mode==='edit'&&existing.some(m=>m.swipes[m.swipeId].review?.status!=='model'))throw Error('存在未通过模型审核的章节，请复核后重试');
 if(mode==='edit' && existing.length && existing.length%3===0 && config.memoryHistory?.at(-1)?.chapter!==existing.length){
   const {extractAndStoreMemoryServer}=await import('../../../server/src/services/novel-gen/finalize');
   await extractAndStoreMemoryServer(workId,existing.at(-1)!.content,existing.length,prefs);
 }
 const last=existing.at(-1);
 const retry=mode==='retry'||mode==='redraft';
 const n=retry?1:(mode==='sample'?1:30)-existing.length;
 if(n<=0)return;
 let done=0;
 const result=await orchestrateNovelChapters({workId,prefs,mode:retry?'swipe':'chapter',...(retry?{targetId:last?.id}:{}),directive:OUTLINE_DIRECTIVE,outline:true,chapters:n,isCancelled:()=>false,onProgress(p){
 if(p.done>done){done=p.done;console.log('完成',retry?existing.length:existing.length+done,p.text.replace(/\s/g,'').length);}}});
 console.log('结果',result.done,result.failed??'正常');
 if(result.failed)process.exitCode=2;
}
