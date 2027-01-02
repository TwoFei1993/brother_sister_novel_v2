import {buildSettingsBlock} from '@shared/engine/prompt/novel/settings-block';
import {defaultNovelSettings} from '@shared/work';
import {countTokens} from '../../tokenize';
import {personStateLine} from '@shared/manuscript/graph/flow/select';
import {chapterRhythm,standardPacing} from '@shared/manuscript/story/openings';
import {roleNames} from '@shared/continuity/quality/facts';
import {continuityGuide} from '@shared/continuity/draft';
import {chapterRange,DEFAULT_TARGET_CHAPTER_WORDS} from '@shared/hooks/chapter-length';
import {bodyLength} from '@shared/hooks/novel-review';
import {decisionGuide,segmentEcho,quotedPlan,holdEnding} from '@shared/continuity/quality/recheck';
import {instructions} from '@shared/manuscript/policy';
import { cue, recall } from '@shared/continuity/checks';
import type { Message } from '@shared/message';
import { memoryView } from './history';
import type { AssembleTail } from '@shared/engine/prompt/context-plan';
import { calcOutputBudget, nextChapterIndex, OUTLINE_DIRECTIVE } from '@shared/hooks/generation-flow';
import { collectWithDefense } from '../../llm/defense';
import { draftBudget, flashWriter } from '../../llm/budget';
import { loadAssembleAssets } from '../assets';
import { buildMacroEnv, scanAndAssemble, type PendingVars } from '../assemble';
import { finalizeChapter } from '../finalize';
import { progressOf, type ChainState, type RunOpts } from '../chainState';

// 只调整续写提示，密集对白本身不构成审核问题。
function endingPace(first:string,words:number){
  const lines=first.split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const dialogue=lines.map(line=>line.length<=24?line.match(/“([^”]{1,13})”/)?.[1]:'');
  const dense=dialogue.some((_,i)=>{
    if(i<9)return false;
    const turns=dialogue.slice(i-9,i+1).filter(Boolean);
    return turns.length>=9&&turns.filter(s=>/[？?]/.test(s!)).length>=3;
  });
  return (words<=600?'余量有限，优先写未完成的关键动作和结果，压缩转场，不铺新支线。':'')+
    (dense?'前段已有密集短问答。除非作者指定这种节奏，下一次让人物用选择或动作回应，别再反复确认同一件事。':'');
}

// 在完整句之间分配进度，绝不删掉原章纲。引语、倒叙、作者另定节奏时不猜切点。
function reserveEnding(plot:string){
  const quoted=quotedPlan(plot);
  if(quoted)return '本段只写到章末揭示之前的准备动作。以下事件和引文专留末段，首段绝不出现原句或透露其内容：'+quoted.ending;
  if(/[“”「」『』"《》()（）]|倒叙|插叙|前半|后半|首段|开场就|一开始就/.test(plot))return '';
  const beats=plot.trim().split(/(?<=[。！？])\s*/u).filter(Boolean);
  if(beats.length<2)return '';
  const tail=beats.slice(Math.ceil(beats.length/2)).join('');
  if(tail.length>360||/不得|禁止|勿|不能|不许|必须|全章|注意|设定|视角|文风/.test(tail))return '';
  const stop=beats[Math.ceil(beats.length/2)-1]!;
  const cue=stop.length<=160&&!/不得|禁止|勿|不能|不许|必须|全章|注意|设定|视角|文风/.test(stop)
    ?'本段停在：'+stop+'写到这里即停，即使字数略少也不回头重复争执。':'';
  return '除非作者另有安排，以下进展专留后半段，本段暂不写出：'+tail+'\n在它发生之前停笔，勿提前揭示结果。'+cue;
}

/** 一次「组装 → LLM → finalize 入库」的完整单轮（client run 的 server 等价物） */
export async function runOnce(
  st: ChainState,
  ctxMessages: Message[],
  directive: string,
  opts: RunOpts,
  reviewOnly=false,
): Promise<Message | null> {
  const { prefs } = st;
  const view = memoryView(st.work, st.messages, opts.swipeTarget?.chapter?.index);
  const events = view.memoryHistory?.slice(-5).map(s=>s.event).filter(Boolean);

  st.onProgress(progressOf(st, 'assembling')); // 组装开始
  // P2.2 绑定三态：按本章章号过滤增量绑定素材（写第 C 章只带 fromChapter≤C 的生效素材）
  const chapterNumber = opts.swipeTarget?.chapter?.index ?? nextChapterIndex(ctxMessages);
  const plan=view.settings.chapterOutlines?.find(c=>c.index===chapterNumber);
  const rhythm=plan?.plot && directive===OUTLINE_DIRECTIVE && !opts.promptDirective &&
    !opts.continuation && !opts.expandChapter && (!opts.segment||opts.segment.part===1)
    ? chapterRhythm(ctxMessages.flatMap(m=>m.chapter && m.chapter.index<chapterNumber &&
      m.chapter.index>=chapterNumber-2?[{chapter:m.chapter.index,text:m.content}]:[]),chapterNumber):'';
  const excerpts=recall(ctxMessages,chapterNumber,[directive,plan?.plot].filter(Boolean).join(' '));
  const clues=view.settings.foreshadows?.filter(f=>f.plantedAt<chapterNumber).map(f=>f.dueAt && !f.resolved ?
    {...f,desc:f.desc+'（'+cue(f.dueAt,chapterNumber)+'）'}:f)
    // 设定块只取最后八条。最接近本章的期限排在末尾，含本章到期项。
    .sort((a,b)=>Math.abs((b.dueAt??Infinity)-chapterNumber)-Math.abs((a.dueAt??Infinity)-chapterNumber));
  const work={...view,settings:{...view.settings,foreshadows:clues,
    characterState:[view.settings.characterState?.slice(0,800),...(events??[]).map(e=>e.slice(0,150)),excerpts && '【历史章末摘录，仅供衔接，禁止复述】',excerpts]
      .filter(Boolean).join('\n')}};
  const assets = await loadAssembleAssets(work, chapterNumber);
  const pending: PendingVars = { work: new Map(), global: new Map() };
  const env = buildMacroEnv(work, assets.cards[0]?.data.name ?? undefined, pending, st.globals);
  const continuity=view.settings.writingPolicy?.strict?continuityGuide([
    plan?.plot,view.settings.pinnedState,view.settings.backgroundNote,view.settings.authorNote,
    opts.initialBuffer?.slice(-800),opts.promptDirective??directive,
  ].filter(Boolean).join('\n')):'';
  const tail: AssembleTail = {
    kind: 'directive',
    text: [opts.promptDirective ?? directive, instructions(view.settings.writingPolicy,chapterNumber,
      [plan?.title,plan?.plot,directive,opts.promptDirective,opts.initialBuffer?.slice(-800)].filter(Boolean).join('\n'),
      ctxMessages.flatMap(m=>m.chapter&&m.chapter.index<chapterNumber?[{chapter:m.chapter.index,get text(){return m.content}}]:[])),
      continuity,
      rhythm,
      !opts.swipeTarget && view.settings.pinnedState && '作者固定设定：'+view.settings.pinnedState,
      plan?.plot && directive===OUTLINE_DIRECTIVE &&
        '悬念只取自当前章纲。在已知人物生死、证物归属与时间线上保持一致，禁止为了钩子临时添加神秘来客、假死反转或新物证。'+
        (opts.segment && opts.segment.part<opts.segment.parts?'本段只推进本章前半程，保留本章最后的发现或行动给末段。':'收在本章最后一个事件，不提前写下一章。'),
      prefs.source==='zhipu' && plan?.plot && !opts.continuation && !opts.expandChapter &&
        directive===OUTLINE_DIRECTIVE && !opts.segment &&
        '历史章节已经结束，不得重演。只写第'+chapterNumber+'章《'+plan.title+'》，须在本章写完以下事件：'+plan.plot
    ].filter(Boolean).join('\n'),
    ...(opts.continuation ? { continuation: true } : {}),
    ...(opts.expandChapter ? { expandChapter: true } : {}),
    ...(opts.segment ? { segment: opts.segment } : {}),
    ...(opts.continueRemaining !== undefined ? { continueRemaining: opts.continueRemaining } : {}),
  };
  const fitted = await scanAndAssemble(work, ctxMessages, tail, assets, env, prefs, chapterNumber, opts.expansionGoal, !opts.swipeTarget, reviewOnly);
  // 组装用的是临时视图，摘要游标须带入同一批次的下一段。历史重写和失效快照不回灌。
  if (!opts.swipeTarget && view===st.work && work.settings.rollingSummary) {
    st.work.settings.rollingSummary=work.settings.rollingSummary;
    st.work.settings.summaryUpTo=work.settings.summaryUpTo;
  }
  const partial=opts.continuation&&opts.segment&&opts.promptDirective===OUTLINE_DIRECTIVE
    ?opts.initialBuffer:undefined;
  const strictPlan=work.settings.writingPolicy?.strict&&plan?.plot&&flashWriter(prefs)&&
    work.settings.targetChapterWords===4000&&!opts.expandChapter&&
    (partial||(!opts.continuation&&directive===OUTLINE_DIRECTIVE));
  const sensory=work.settings.writingPolicy?.people.some(p=>p.from<=chapterNumber&&/低视力|视力受损|失明|只能看清大字/.test(p.state))
    ?'遵守各人当前的视觉能力，写清谁凭触觉、听觉或辅助工具获取信息。章纲指定本人摸到或认出的线索，不能交由旁人代劳。':'';
  const deadline=/倒计时|撤离|限时|截止|赶在|末班|分钟/.test((plan?.plot??'')+(partial??''))
    ?'核对剩余时间和已用时间，给后续行动留够时间。未指定时限时避免自造分钟数。设备存放多久不等于连续运转多久，交代启动契机。':'';
  const held=strictPlan&&partial&&plan&&bodyLength(partial)<chapterRange(DEFAULT_TARGET_CHAPTER_WORDS).min
    ?holdEnding(partial,plan.plot):undefined;
  const pacing=held&&opts.segment
    ?'原稿最后一段指定引语已经保留，程序会自动放回章末。只写插在这句之前的约'+opts.segment.words+'字正文。补足此前的阻力、选择与发现过程，紧接前文，停在引语揭示前。禁止重复原句或描写其后反应。'
    :(opts.segment
    ? partial
      ? '已写 '+bodyLength(partial)+' 字，只补写约 '+opts.segment.words+' 字，承接末句，不重复标题、开头、已完成的动作或对白。直接完成章纲剩余事件，保留时间、转场、物件交接与最后一个动作。'
      : '本段写约 '+opts.segment.words+' 字，只写前半程，最后的行动和结果留给下一段。按剧情安排场景，不要用连续短问短答拖延进展。在完整段落后停笔，不收尾。'
    : standardPacing)+
    deadline+decisionGuide(plan?.plot??'')+'分章不代表过夜，转述前事和预告活动先核对相对日期。按章纲演出最后动作，包括交换之后各自的新位置和分工。'+
    '写对白时区分各自的立场、口中的猜测和实际真相。改口要有触发原因，条件与回答不能颠倒。回忆中的年龄用当年时间核算，保持说话人和物件归属清楚。'+
    '章纲只定事件，除指定原句外不照搬概述。规则只完整讲一次，后面写违反规则的具体代价。上段已有对白时直接接反应，不重抄对白补说话人。人物移动时核对随身物件、有线设备的连接、谁能听见谁。已完成的递交、收纳、付款不要再做一遍。避免让角色明知故问或用旁白复述刚演过的含义。'+
    '人名逐字照设定，不能用同音字。确认每个人对谁承诺了什么、谁替谁做事。让职业习惯体现在动作上，别让当事人像旁观者一样谈论自己的职责。'+
    '账目或约定按原文区分已经履行和仍未履行的部分，不擅加金额、日期、找零或额外约定。不要为了凑字数发明过去的交易。用眼前的选择和代价推动关系变化。'+
    '章末留给下一章的动作必须还能继续，尚在使用的物品不能提前耗尽。'+
    (strictPlan&&opts.segment?.parts===2&&plan?.plot
      ?opts.segment.part===1
        ?reserveEnding(plan.plot)+'本段达到 '+Math.round(opts.segment.words*1.1)+' 字前用完整句停笔。整章目标不是本段任务。'
        :'先核对上段结尾每个人、每件道具最后所在的位置，留出篇幅演完最后一幕，避免一句话带过。'+
          (bodyLength(partial??'')>=chapterRange(DEFAULT_TARGET_CHAPTER_WORDS).min?'已达合格下限，补写字数仅是上限。若只差一个动作或一句回答，只完成它就停笔，不回头补写往事。':'')+endingPace(partial??'',opts.segment.words)
      :'');
  if(strictPlan && plan){
    const last=fitted.messages.at(-1);
    const focus='第'+chapterNumber+'章《'+plan.title+'》：'+plan.plot+
      '。严格按章纲指定的人物、行动和结果写，不能交换行动者，不引入额外谜题。'+sensory+pacing;
    if(last?.role==='user')last.content+='\n【执行本章】'+focus;
  }
  if (prefs.semanticReview && !st.reviewContext) {
    const settings=work.settings;
    const previous=ctxMessages.filter(m=>m.chapter && m.chapter.index<chapterNumber);
    const cast=assets.cards.map((c,i)=>[c.data.name,c.data.description,assets.bios[i]].join(' ')).join('\n').slice(0,5000);
    const policy=instructions(settings.writingPolicy,chapterNumber,plan?.plot??'',previous.map(m=>({chapter:m.chapter!.index,text:m.content})));
    // 人物的章号、姓名和状态是同一条引文。只登记实际注入且已生效的记录，不把文风示例当作事实。
    const selected=new Set(policy.split('\n'));
    const states=settings.writingPolicy?.people.filter(p=>p.from<=chapterNumber&&p.state)
      .map(personStateLine).filter(line=>selected.has(line))??[];
    st.reviewSources=[fitted.reviewWorld,cast,...states];
    st.reviewContext=JSON.stringify({
      world:fitted.reviewWorld,author:settings.authorNote,background:settings.backgroundNote,pinned:settings.pinnedState,
      cast,
      naming:settings.writingPolicy?.strict?roleNames(plan?.plot??'',settings.chapterOutlines??[]):undefined,
      state:settings.characterState,style:settings.writingPolicy?.style,
      policy,
      previous:previous.slice(-2).map(m=>({chapter:m.chapter!.index,content:m.content})),
      finale:settings.desiredChapterCount===chapterNumber,
    });
  }
  // 严格按纲且没有自定义预设时，避免通用连载反转模板覆盖作者已写定的章末事件。
  if((!opts.promptDirective||partial) && st.reviewContext && strictPlan && !assets.preset &&
     !work.settings.stylePresetIds?.length && !assets.regexScripts.length && !Object.keys(work.settings.presetPromptOverrides??{}).length &&
     (!work.settings.format || work.settings.format==='default') && work.settings.writingStyle==='default' &&
     work.settings.genre==='custom' && !assets.factions.length && !assets.cards.length &&
     plan?.plot &&
     (prefs.maxContext??65536)>=32768 && st.reviewContext.length<24000){
    const cfg=work.settings;
    const boundary=cfg.chapterOutlines?.filter(c=>c.index>chapterNumber)
      .sort((a,b)=>a.index-b.index).slice(0,2).map(c=>'第'+c.index+'章 '+c.plot).join('\n').slice(0,600);
    // 已进入审核上下文的背景与状态只写一次，空白自定义题材不补入默认兄妹关系。
    const implicitRelation=cfg.relationType===defaultNovelSettings.relationType &&
      !cfg.brotherPersonalities.length && !cfg.sisterPersonalities.length &&
      !cfg.customBrotherPersonality && !cfg.customSisterPersonality && !cfg.brotherAbility && !cfg.sisterAbility;
    const guide=[buildSettingsBlock({...cfg,backgroundNote:'',characterState:'',
    },{omitDefaultRelation:implicitRelation}),cfg.customSubGenre,cfg.rollingSummary].filter(Boolean).join('\n');
    const compact:typeof fitted.messages=[
      {role:'system',content:'写中文小说《'+work.title+'》。'+guide+'\n'+continuity+'\n依据资料完成当前章。优先遵循作者设定，历史正文是已发生事实，不复述。未来事实只为防止矛盾。仅在大结局解决全书主线。\n'+st.reviewContext},
      {role:'user',content:(boundary?'以下留给后文，不得提前发生或揭晓，也不要把未来状态当成现在：\n'+boundary+'\n':'')+
        rhythm+'\n本次仅写第'+chapterNumber+'章《'+plan.title+'》：'+plan.plot+
        '\n章纲每一项都是事实，先在心里确认行动者、数量、物件状态、时限和结果。未说出口的隐情只用行为暗示。只落实上述事件，不加额外谜题。'+
        (partial?'\n【本章已写正文】\n'+(held?.prefix??partial)+'\n【续写要求】':
          '第一行写“# 第'+chapterNumber+'章 '+plan.title+'”，随后只写正文。')+
        (opts.segment?'字数含标点不含空白。':'目标约4000字，含标点不含空白，严格控制在3000至5000字。')+
        sensory+pacing+((!opts.segment||partial)&&chapterNumber===cfg.desiredChapterCount?'本章大结局，完整收束。':'')}
    ];
    const {count}=await countTokens(prefs.source,prefs.model,compact.map(m=>m.content).join('\n'));
    if(count<=(prefs.maxContext??65536)-(prefs.maxTokens??8192)){
      fitted.messages=compact;
      fitted.promptTokens=count;
    }
  }
  if(reviewOnly)return opts.swipeTarget??null;
  const thinkingOn = prefs.thinking ?? !flashWriter(prefs);
  const targetWords = opts.expansionGoal ?? work.settings.targetChapterWords ?? DEFAULT_TARGET_CHAPTER_WORDS;
  const effMaxTokens = draftBudget(prefs,
    opts.effMaxTokensOverride ?? calcOutputBudget(targetWords, thinkingOn, opts.maxTokensScale ?? 1),
    opts.segment?.words ?? opts.continueRemaining);
  st.onProgress(progressOf(st, opts.continuation ? 'continuing' : 'generating'));
  const startedAt = Date.now();
  // 只在计划分段且首段完整落句时换段，截断补写仍紧接上一字符。
  const joinText=(next:string)=>{
    if(held)return held.join(next);
    const prev=opts.initialBuffer??'';
    return prev+(strictPlan&&opts.segment&&/[。！？][”」』]?$/.test(prev)&&
      !/^(?:#|第.{1,10}章)/.test(next)&&/^[^\s，。！？、；：”」』]/u.test(next)?'\n\n':'')+next;
  };
  const r = await collectWithDefense({
    source: prefs.source,
    model: prefs.model ?? '',
    messages: fitted.messages,
    // 采样参数映射与 client buildGenerateBody 同构（thinking 仅 true 时下发）
    params: {
      ...(prefs.temperature !== undefined ? { temperature: prefs.temperature } : {}),
      ...(prefs.frequencyPenalty !== undefined ? { frequency_penalty: prefs.frequencyPenalty } : {}),
      ...(prefs.presencePenalty !== undefined ? { presence_penalty: prefs.presencePenalty } : {}),
      ...(prefs.repetitionPenalty !== undefined ? { repetition_penalty: prefs.repetitionPenalty } : {}),
      ...(!opts.thinkingOff && thinkingOn ? { thinking: true } : {}),
    },
    maxTokens: effMaxTokens,
    tokenCeiling: prefs.maxTokens,
    isCancelled: st.isCancelled,
    retryIdle: flashWriter(prefs),
    // 流式进度：生成过程中即上报「当前章累计正文」（节流落盘），界面可见字数增长——
    // 此前正文整段聚合后才随 saving 一次性出现，生成期间界面只能显示空白或上一章残留
    onText: (textSoFar) =>
      st.onProgress(progressOf(st, opts.continuation ? 'continuing' : 'generating', joinText(textSoFar))),
  });
  st.inputChars=(st.inputChars??0)+fitted.messages.reduce((n,m)=>n+m.content.length,0);
  st.elapsed=(st.elapsed??0)+Math.max(0,Date.now()-startedAt);
  st.finish = r.finish;
  st.lastError = r.text.trim() ? '' : r.lastErr;
  if (!r.text.trim()) return null;
  if (opts.initialBuffer && r.text.trim() === opts.initialBuffer.trim()) {
    st.lastError = '上游只返回原文，未追加任何内容';
    return null;
  }
  const msg = await finalizeChapter({
    work,
    messages: ctxMessages,
    directive,
    swipeTarget: opts.swipeTarget ?? null,
    assets,
    env,
    prefs,
    promptTokens: fitted.promptTokens,
    activatedIds: fitted.activatedIds,
    startedAt,
    pending,
    buffer: joinText(strictPlan&&partial&&opts.segment ? segmentEcho(held?.prefix??partial,r.text) : r.text),
    initialBuffer: opts.initialBuffer,
    thinking: r.thinking,
    ...(opts.persistMessageId ? { messageId: opts.persistMessageId } : {}),
    ...(opts.keepTitle ? { keepTitle: opts.keepTitle } : {}),
  });
  st.chapterText = msg.content;
  return msg;
}
