import {adaptationHints,fidelityGuide} from '@shared/continuity/quality/adaptation';
/**
 * 分集剧本三种模式的提示词组装与产出校验（设计共识 2026-11-26 第 3.3 节）：
 * - buildAdaptMessages：从原文切片改编
 * - buildContinueMessages：按梗概续写（沿用前文格式）
 * - buildRewriteMessages：按作者意见重写
 * 本集的数据来源统一由 lib/pipeline/source 的 assembleEpisodeSource 给出；系统词文本见 prompts-episode-rules。
 */
import type { GenerateMessage } from '../../../../api/llm';
import type { DuanjuEpisode, DuanjuProject } from '@shared/duanju';
import { effectiveEpisodeScript, type EpisodeSource } from '../pipeline/source';
import { stripModelWrapper } from '../output-clean';
import { adaptSystem, continueSystem, REWRITE_SYSTEM, FINAL_EPISODE } from './prompts-episode-rules';

/** 人物档案 / 场景档案带进提示词的截断长度 */
const PROFILE_CHARS = 80;
const SPEC_CHARS = 40;
/** 续写时格式范例取前文的开头多少字 */
const FORMAT_SAMPLE_CHARS = 400;
/** 更早各集只带结尾多少字 */
const EARLIER_TAIL_CHARS = 300;
/** 续写时全文带入的最近几集 */
const RECENT_FULL = 2;
/** 产出的最短正文（少于此视为没写完） */
const MIN_SCRIPT_CHARS = 200;

function castList(project: DuanjuProject): string {
  if (project.characters.length === 0) return '（暂无角色档案——人名沿用原文 / 前文里的写法）';
  return project.characters.map((c) => `- ${c.name}：${c.profile.slice(0, PROFILE_CHARS)}`).join('\n');
}

function sceneList(project: DuanjuProject): string {
  if (project.scenes.length === 0) return '（暂无场景档案——地点名沿用原文 / 前文里的写法）';
  return project.scenes.map((s) => `- ${s.name}：${s.spec.slice(0, SPEC_CHARS)}`).join('\n');
}

/** 全剧背景：审核卡 + 人物 / 场景清单（人名与场景名以档案写法为准——拆镜头按名精确匹配） */
function seriesBlock(project: DuanjuProject): string {
  const rc = project.reviewCards;
  return [
    `全剧：目标 ${project.targetEpisodes} 集。`,
    rc.summary ? `剧情概括：${rc.summary}` : '',
    rc.conflict ? `主要冲突：${rc.conflict}` : '',
    rc.characterRelations ? `人物关系：${rc.characterRelations}` : '',
    `人物清单：\n${castList(project)}`,
    `场景清单：\n${sceneList(project)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function episodeBlock(ep: DuanjuEpisode, src: EpisodeSource): string {
  return [
    `【本集】第 ${ep.index} 集《${ep.title}》`,
    `本集梗概：${ep.synopsis.trim() || '（无）'}`,
    src.handoff ? '上一集末镜的地点、人物、道具、站位与动作结果（以剧本为准，转场需有交代）：'+src.handoff : '',
    src.prevTail ? `上一集结尾（开场承接它的状态，不复述）：\n…${src.prevTail}` : '',
    src.nextSynopsis ? `下一集梗概（不要写进去）：${src.nextSynopsis}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const user = (parts: Array<string | false | undefined>): GenerateMessage => ({
  role: 'user',
  content: parts.filter((p): p is string => Boolean(p)).join('\n\n'),
});

export function buildAdaptMessages(project: DuanjuProject, ep: DuanjuEpisode, src: EpisodeSource): GenerateMessage[] {
  return [
    { role: 'system', content: adaptSystem(ep.index === project.targetEpisodes) },
    user([
      seriesBlock(project),
      // 改编时只给上集的内容，不把旧场号作为本集的编号范例。
      episodeBlock(ep, {...src,prevTail:src.prevTail?.replace(/^场\s*\d+[^\n]*/gm,'').trim()}),
      src.source
        ? [src.anchorsNote ? `范围说明：${src.anchorsNote}` : '', `【本集对应原文】\n${src.source.text}`]
            .filter(Boolean)
            .join('\n')
        : '（没有可用的原文——按本集梗概写，不自行发明主线之外的事件）',
      '保留原文证据的确定程度。不得把模糊年份、估计时间写成明确日期，也不可把听说、推测写成亲见或定论。分清下令者与执行者，不交换人名、时间、物证归属。',
      '【原文结束】本集必须覆盖：'+ep.synopsis,
      fidelityGuide,...adaptationHints(src.source?.text??'',ep.synopsis),
      (src.source?.text.match(/^第[一二三四五六七八九十百零〇两\d]+章/gm)?.length===3?'本集三章，按顺序各占三场。':'')+
      '先核对原文末段的行动者、关键选择和结果，给转折与结果预留最后两场，别把篇幅全用在开场。交接前写清谁拿着什么，问答要接得上，不提前说破下一场的计策。本次写9场，每场总计约115字。每场只写一段约75字的可拍动作，配两句各12–16字的短对白，整集台词约300字，禁止长篇解释。每句对白必须另起一行，角色名加中文冒号，绝对不能把动作和台词写在同一行。不要将动作拼进人名。',
      `请输出第 ${ep.index} 集完整剧本。第一行从“场1 内·地点·日”或相应外景夜景格式开始。只写8–12场，800–1500字。每行场头最后一个字只允许日或夜。午后、傍晚、雨后等时段天气写进动作行。禁止复制上集末尾。每场用一行动作和至少一句对白推进，动作不读成台词。最后一场写完立即停止。${ep.index===project.targetEpisodes?FINAL_EPISODE:''}`,
    ]),
  ];
}

/** 本集之前已有剧本的集：最近几集（全文带入）与更早的集（只带结尾） */
function previousScripts(
  project: DuanjuProject,
  ep: DuanjuEpisode,
): { recent: DuanjuEpisode[]; earlier: DuanjuEpisode[]; scriptOf: (e: DuanjuEpisode) => string } {
  const before = project.episodes
    .filter((e) => e.index < ep.index && effectiveEpisodeScript(project, e))
    .sort((a, b) => a.index - b.index);
  return {
    recent: before.slice(-RECENT_FULL),
    earlier: before.slice(0, -RECENT_FULL),
    scriptOf: (e) => effectiveEpisodeScript(project, e)!.trim(),
  };
}

export function buildContinueMessages(project: DuanjuProject, ep: DuanjuEpisode, src: EpisodeSource): GenerateMessage[] {
  const { recent, earlier, scriptOf } = previousScripts(project, ep);
  const latest = recent.at(-1);
  return [
    { role: 'system', content: continueSystem(ep.index === project.targetEpisodes) },
    user([
      seriesBlock(project),
      episodeBlock(ep, src),
      recent.length > 0
        ? `【最近剧本（全文）】\n${recent.map((e) => `第 ${e.index} 集《${e.title}》：\n${scriptOf(e)}`).join('\n\n')}`
        : '',
      earlier.length > 0
        ? `【更早各集结尾】\n${earlier.map((e) => `第 ${e.index} 集：…${scriptOf(e).slice(-EARLIER_TAIL_CHARS)}`).join('\n')}`
        : '',
      latest
        ? `【前文格式范例】（排版与写法照此）\n${scriptOf(latest).slice(0, FORMAT_SAMPLE_CHARS)}`
        : '（没有前文范例：用场次式——每场以「场1 内·地点·日」这样的场次行开头，对白写成「角色名：台词」）',
      `请输出第 ${ep.index} 集完整剧本。`,
    ]),
  ];
}

export function buildRewriteMessages(
  project: DuanjuProject,
  ep: DuanjuEpisode,
  currentScript: string,
  directive: string,
): GenerateMessage[] {
  return [
    { role: 'system', content: ep.index === project.targetEpisodes ? REWRITE_SYSTEM + '\n' + FINAL_EPISODE : REWRITE_SYSTEM },
    user([
      seriesBlock(project),
      `【本集】第 ${ep.index} 集《${ep.title}》\n本集梗概：${ep.synopsis.trim() || '（无）'}`,
      `【作者修改意见】\n${directive.trim()}`,
      `【本集现有剧本】\n${currentScript.trim()}`,
      `请输出修订后的第 ${ep.index} 集完整剧本。`,
    ]),
  ];
}

/** 模型输出 → 剧本正文（剥代码块围栏与首尾解释行） */
export const cleanEpisodeScript = stripModelWrapper;

/** 只对明确属于日或夜的场头转换，时段移至动作行。天气与晨昏交界不猜。 */
export function normalizeSceneTime(text:string){
  return text.replace(/^(场\s*\d+[ \t]+[内外]·[^·\r\n]+·)(上午|中午|午后|下午|白天|深夜|午夜|夜晚|半夜)[ \t]*\r?\n(?:[ \t]*\r?\n)*([^\r\n]+)/gm,
    (_,head:string,time:string,next:string)=>{
      const period=time.includes('夜')?'夜':'日';
      const line=next.trimStart();
      const prefix=line.startsWith(time)?'':time+(/^[^。！？，]{1,24}[：:]|^场\s*\d/.test(line)?'。\n':'，');
      return head+period+'\n'+prefix+next;
    });
}

/** 修复同一行的动作和多轮对白，不猜陌生角色，不拆引语和画面文字。 */
export function splitSceneDialogue(text:string,source:string){
  if(!source)return text;
  return text.split('\n').map(line=>{
    if(!line.includes('：')||/[\[\]“”「」『』"【】]/.test(line))return line;
    return line.replace(/([。！？…])[ \t]*([\u4e00-\u9fff]{2,4})(?=：)/g,(original,end:string,name:string)=>{
      if(/^(动作|场景|音效|字幕|画面|镜头|旁白|说明|特写|转场|时间|地点|备注|对白)$|(?:说|问|答|喊|写道|说道|表示|提醒)$/.test(name))return original;
      return source.includes(name)?end+'\n'+name:original;
    });
  }).join('\n');
}

export function spokenLength(scene:string):number {
  const dialogue=scene.replace(/\[(SFX|画面文字)\][\s\S]*?\[\/\1\]/g,'');
  const lines=dialogue.matchAll(/^[ \t]*(?!(?:动作|画面|字幕|音效|场景|转场|特写|镜头|SFX|画面文字|旁白说明|时间|地点|备注|说明|对白)(?:（[^）\n]*）)?[：:])[\p{L}\d·]{1,18}(?:（[^）\n]*）)?[：:][ \t]*(.+)$/gmu);
  let chars=0;
  for(const m of lines)chars+=m[1]!.replace(/[^\p{L}\d]/gu,'').length;
  return chars;
}

/** 产出的剧本是否可用：不可用返回人话原因 */
export function validateEpisodeScript(text: string, adaptation=false): string | null {
  const length = text.replace(/\s/g, '').length;
  if (!length) return '模型没有输出剧本';
  if (length < MIN_SCRIPT_CHARS) return `剧本过短（${length} 字），可能没写完`;
  if(adaptation){
    const scenes=text.trim().split(/^(?=场\s*\d+)/m);
    if(scenes.length<8||scenes.length>12)return '改编剧本须为 8–12 场，当前场次不符';
    let spoken=0;
    for(const [i,scene] of scenes.entries()){
      const header=scene.match(/^场\s*(\d+)[ \t]+[内外]·[^·\r\n]+·[日夜][ \t]*\r?(?:\n|$)/);
      if(!header||Number(header[1])!==i+1)return '请从场1连续编号并核对场'+(i+1)+'的内外景、地点和日夜';
      let open:string|undefined;
      for(const [,close,tag] of scene.matchAll(/\[(\/?)(SFX|画面文字)\]/g)){
        if(close?open!==tag:!!open)return '场'+(i+1)+'音效或画面文字标签未正确配对';
        open=close?undefined:tag;
      }
      if(open)return '场'+(i+1)+open+'标签未正确配对';
      const chars=spokenLength(scene);
      if(!chars)return '场'+(i+1)+'缺少角色对白';
      spoken+=chars;
    }
    if(length<800||length>1500)return '改编剧本共'+length+'字，请控制在 800–1500 字';
    const seconds=Math.round(spoken/4+scenes.length*2);
    if(seconds<60||seconds>120)return '对白共'+spoken+'字，估计'+seconds+'秒，请把对白调整至250–350字，控制在60–120秒';
  }
  return null;
}
