import {adaptationProblems} from '@shared/continuity/quality/adaptation';
import {orderBoarding} from '@shared/continuity/quality/closing';
import {WRITING_MODEL} from '@shared/llm/source';
/**
 * 单集剧本生成（设计共识 2026-11-26 第 3.3 节）：组装提示词 → 后台任务 → 清洗与校验。
 * 手动入口（剧本 tab 的改编 / 续写 / 重写）与流水线共用；结果先进草稿还是直接落库由调用方决定。
 */
import type { DuanjuEpisode, DuanjuProject } from '@shared/duanju';

import {
  buildAdaptMessages,
  buildContinueMessages,
  buildRewriteMessages,
  cleanEpisodeScript,normalizeSceneTime,splitSceneDialogue,
  validateEpisodeScript,
} from '../prompts/prompts-episode';
import { runBgTask, type BgTaskBody, type PollOptions } from './bgTask';
import { assembleEpisodeSource, effectiveEpisodeScript } from './source';

export interface LlmPrefsLite {
  source: string;
  model: string;
}

/** rewrite=按作者意见重写现有剧本；缺省=按本集来源自动选择改编或续写 */
export interface EpisodeGenOptions extends PollOptions {
  kind?: 'rewrite';
  correction?: string;
  /** 重写时的修改意见 */
  directive?: string;
  /** 断点里的在途任务：先查它的状态，不盲目重提 */
  existingTaskId?: string;
  onSubmitted?: (taskId: string) => void;
}

/** 本集用哪种方式写（给按钮与进度文案用） */
export function episodeGenMode(project: DuanjuProject, ep: DuanjuEpisode): 'adapt' | 'continue' {
  return assembleEpisodeSource(project, ep).mode;
}

export function episodeTaskBody(project: DuanjuProject, ep: DuanjuEpisode, prefs: LlmPrefsLite, opts: EpisodeGenOptions = {}): BgTaskBody {
  let messages: BgTaskBody['messages'];
  let action: string;
  if (opts.kind === 'rewrite') {
    messages = buildRewriteMessages(project, ep, effectiveEpisodeScript(project, ep) ?? '', opts.directive ?? '');
    action = '重写剧本';
  } else {
    const src = assembleEpisodeSource(project, ep);
    messages = src.mode === 'continue' ? buildContinueMessages(project, ep, src) : buildAdaptMessages(project, ep, src);
    if(opts.correction && src.mode==='adapt'){
      const last=messages.at(-1)!;
      const size=Number(opts.correction.match(/改编剧本共(\d+)字/)?.[1]);
      const hint=/对白共/.test(opts.correction)?'每场限两句短对白，每句约15字，其余信息用动作呈现。'
        :size>1500?'每场压缩至约110字，合并重复动作，不删关键结果。'
        :size<800||opts.correction.includes('过短')?'每场补足可拍动作至约80字，不靠堆对白增加篇幅。'
        :opts.correction.includes('缺少角色对白')?'动作后换行，每场至少两句分行对白，不能把人名藏在动作句末。'
        :/连续编号|内外景/.test(opts.correction)?'场头末尾必须是·日或·夜，把天气与具体时间写到下一行动作里。':'';
      last.content+='\n上次输出未通过检查：'+opts.correction+'。'+hint+'请依据本集原文重新输出完整剧本，不写说明。';
    }
    action = src.mode === 'continue' ? '续写剧本' : '改编剧本';
  }
  return {
    source: prefs.source,
    model: prefs.model,
    messages,
    thinking: false,
    params: action==='改编剧本' && prefs.source==='claude' && prefs.model===WRITING_MODEL
      ? {max_tokens:4800,temperature:0.65} : { max_tokens: 32000 },
    label: `${action}·第${ep.index}集`,
  };
}

/** 生成某一集的剧本，返回清洗后的正文；模型没给出可用剧本时抛人话错误 */
export class EpisodeValidationError extends Error {}

export async function generateEpisodeScript(
  project: DuanjuProject,
  ep: DuanjuEpisode,
  prefs: LlmPrefsLite,
  opts: EpisodeGenOptions = {},
): Promise<string> {
  const raw = cleanEpisodeScript(await runBgTask(episodeTaskBody(project, ep, prefs, opts), opts));
  const src=opts.kind!=='rewrite'?assembleEpisodeSource(project,ep):undefined;
  const source=src?.source?.text??'';
  const text=src?.mode==='adapt'
    ?orderBoarding(splitSceneDialogue(normalizeSceneTime(raw),source),source,ep.synopsis??''):raw;
  const problem = validateEpisodeScript(text,src?.mode==='adapt');
  if (problem) throw new EpisodeValidationError(problem);
  if(src?.mode==='adapt'&&src.source?.text){
    const issues=adaptationProblems(text,src.source.text,ep.synopsis);
    if(issues.length)throw new EpisodeValidationError(issues.join('；'));
  }
  return text;
}
