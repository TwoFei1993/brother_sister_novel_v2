import type { DuanjuProject } from '../duanju';
export interface StoryboardIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  shotId?: string;
  scene?: number;
}

import type { DuanjuShot } from '../duanju';
import { scriptScopeOf } from './script';
import { splitDialogSpeakers } from './dialog';

interface Line { name: string; line: string }
interface Scene { id: number; lines: Line[]; sounds: string[]; texts: string[] }
const clean = (s: string) => s.replace(/[\p{P}\s]/gu, '');
const newScene = (id: number): Scene => ({ id, lines: [], sounds: [], texts: [] });

/** 兼容历史场头、单行音效、配对标签。对白按人名和顺序比较，不拿任意子串冒充完整一句。 */
function readScenes(script: string, cast: string[]): Scene[] {
  const scenes: Scene[] = [];
  let cur = newScene(1);
  for (const raw of script.split(/\r?\n/)) {
    const row = raw.trim().replace(/^#+\s*/, '');
    const heading = /^(?:场(?:景)?\s*(\d+)|第\s*(\d+)\s*场)/.exec(row);
    if (heading) {
      cur = newScene(Number(heading[1] ?? heading[2]));
      scenes.push(cur);
      continue;
    }
    const tag = /(?:\[|【)(SFX|画面文字)(?:\]|】)\s*[:：]?\s*(.*?)(?:\[\/\1\]|【\/\1】|$)/gi;
    const plain = row.replace(tag, (_, type: string, value: string) => {
      const target = type === '画面文字' ? cur.texts : cur.sounds;
      if (value.trim()) target.push(value.trim());
      return '';
    }).trim();
    const dialog = /^([^：:]{1,40}?)\s*[：:]\s*(.+)$/.exec(plain);
    if (!dialog) continue;
    const prefix = dialog[1]!.replace(/[（(].*?[）)]/g, '');
    if (/^(场景|旁白说明|字幕|音效|画面文字|镜头|动作|画面|时间|地点)$/.test(prefix)) continue;
    // 优先精确匹配。仅在姓名后是明确的动作或发声词时拆前缀，避免「甲乙」冒充「甲」。
    const action = /^(回头|转身|转头|厉喝|喊|低声|轻声|怒吼|答道|说道|问道|笑道|拔剑|横剑|握|攥|紧攥|举|抬|扣|压住|仰头|伸手|退入|看向|望向|低头|转向|大声|指着)/;
    const known = cast.find(n=>prefix === n) ?? cast.find(n=>prefix.startsWith(n) && action.test(prefix.slice(n.length)));
    const explicit = /[（(]/.test(dialog[1]!);
    // 未建档的临时角色也要核对；不将解释动作的长短语自动归成说话人。
    const bare = /^[\p{L}·]{1,5}$/u.test(prefix) && !/(了|着|的是|变成|只见|传来|出现|响起|写着|分别)/.test(prefix);
    if (known || explicit || bare) cur.lines.push({ name: known ?? prefix, line: dialog[2]! });
  }
  return scenes.length ? scenes : [cur];
}

function normalized(lines: Line[]): Line[] {
  const result: Line[] = [];
  for (const {name,line} of lines) {
    const prev = result.at(-1);
    if (prev && prev.name === name) prev.line += clean(line);
    else result.push({name, line:clean(line)});
  }
  return result;
}

function checkScene(scene: Scene, shots: DuanjuShot[], issues: StoryboardIssue[]) {
  const fail = (code:string, reason:string) => issues.push({
    code, severity:'error', scene:scene.id, message:'场' + scene.id + ' ' + reason,
  });
  if (!shots.length) {
    fail('SCENE_MISSING','缺少对应镜头，请补镜或指定剧本场号');
    return;
  }
  const expected = normalized(scene.lines);
  const actual = normalized(shots.flatMap(s => splitDialogSpeakers(s.dialog ?? '', s.speaker ?? '')));
  for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
    const a = expected[i], b = actual[i];
    if (a && b && a.name === b.name && a.line === b.line) continue;
    if (a) fail('DIALOG_MISSING','第' + (i+1) + '轮台词未按原人、原序承载：' + a.name + '「' + a.line.slice(0,32) + '」');
    if (b) fail('DIALOG_EXTRA','请核对分镜第' + (i+1) + '轮：' + b.name + '「' + b.line.slice(0,32) + '」');
    break; // 避免错位后逐条连锁误报，修正首个差异后重新核对。
  }
  const cues = (required:string[], provided:string[], code:string, label:string) => {
    let rest = provided.join('\n').replace(/\s+/g,' ');
    for (const item of required) {
      const key = item.replace(/\s+/g,' ');
      const pos = rest.indexOf(key);
      if (pos < 0) fail(code, label + '未按顺序保留：' + item.slice(0,48));
      else rest = rest.slice(pos + key.length);
    }
  };
  cues(scene.sounds, shots.map(s=>s.sound ?? ''),'SOUND_MISSING','音效');
  cues(scene.texts, shots.map(s=>s.onScreenText ?? ''),'TEXT_MISSING','画面文字');
}

function checkShot(shot:DuanjuShot, project:DuanjuProject, issues:StoryboardIssue[]) {
  const fail = (code:string,reason:string) => issues.push({
    severity:'error',code,message:'S' + shot.index + ' ' + reason,shotId:shot.id,scene:shot.scriptScene,
  });
  if (!shot.actionStart?.trim() || !shot.actionEnd?.trim() || !shot.endState?.trim()) fail('ACTION','请补全动作起点、终点和段末状态');
  const grid = shot.gridParts ?? [];
  if (grid.length !== 4 || grid.some(p=>!p.trim())) fail('GRID','需要四格非空的连续画面');
  if (!shot.durationSec || shot.durationSec < 4 || shot.durationSec > 15) fail('DURATION','镜头时长须为 4–15 秒');
  if (shot.unresolvedCharacters?.length || (shot.characterIds ?? []).some(id=>!project.characters.some(c=>c.id===id))) {
    fail('CAST','角色引用失效或未匹配，请重新绑定 ' + (shot.unresolvedCharacters ?? []).join('、'));
  }
  if (shot.unresolvedScene || (shot.sceneId && !project.scenes.some(c=>c.id===shot.sceneId))) {
    fail('LOCATION','场景引用失效或未匹配，请重新选择 ' + (shot.unresolvedScene ?? ''));
  }
  if (shot.propIds?.some(id=>!project.props?.some(p=>p.id===id))) fail('PROP','道具引用失效');
  const parts = [shot.actionStart, shot.actionEnd, shot.staging, shot.endState, ...grid, shot.dialog, shot.sound,shot.onScreenText];
  if (parts.some(t=>t && /\{[A-Za-z_][\w-]*\}/.test(t))) fail('PLACEHOLDER','仍含未替换的占位符');
  const pairs = splitDialogSpeakers(shot.dialog ?? '',shot.speaker ?? '');
  const names = (shot.speaker ?? '').split(/[、,，]/).map(n=>n.trim()).filter(Boolean);
  if (pairs.length !== names.length) fail('SPEAKER','每句台词应对应一个说话人，用「；」分句、「、」分名');
  for (const name of new Set(names)) {
    if (!project.characters.some(c=>c.name.trim()===name) && !/^(旁白|画外音|广播|系统)$/.test(name)) {
      fail('SPEAKER','说话人未建档：' + name);
    }
  }
  if (shot.durationSec && clean(shot.dialog ?? '').length > (shot.durationSec - 2) * 4) fail('BUDGET','对白超过镜头时长，请拆镜或延长');
}

export function auditStoryboard(project:DuanjuProject,episodeId:string):StoryboardIssue[] {
  const issues: StoryboardIssue[] = [];
  const ep = project.episodes.find(e=>e.id===episodeId);
  const script = ep?.script?.trim() ||
    (ep?.index === 1 && scriptScopeOf(project)==='episode1' ? project.script.text.trim() : '');
  if (!script) issues.push({severity:'error',code:'SCRIPT',message:'请先补齐本集剧本'});
  const shots = project.shots.filter(s=>s.episodeId===episodeId).sort((a,b)=>a.index-b.index);
  const scenes = readScenes(script, project.characters.map(c=>c.name.trim()).filter(Boolean).sort((a,b)=>b.length-a.length));
  const ids = scenes.map(s=>s.id);
  if (new Set(ids).size !== ids.length) issues.push({severity:'error',code:'SCENE_DUPLICATE',message:'剧本场号重复，请先修正'});
  const grouped = new Map<number,DuanjuShot[]>();
  let last = -1;
  shots.forEach((shot,i)=>{
    checkShot(shot,project,issues);
    if (shot.index !== i+1) issues.push({severity:'error',code:'INDEX',shotId:shot.id,message:'镜号不连续或重复，请重新排序'});
    const id = shot.scriptScene ?? (scenes.length===1 ? ids[0] : undefined);
    const order = id === undefined ? -1 : ids.indexOf(id);
    if (id===undefined || order < 0 || order < last) {
      issues.push({severity:'error',code:'SCENE',shotId:shot.id,message:'S'+shot.index+' 剧本场号缺失、无效或乱序'});
      return;
    }
    last=order;
    const list=grouped.get(id) ?? [];
    list.push(shot);
    grouped.set(id,list);
  });
  if (script) for (const scene of scenes) checkScene(scene, grouped.get(scene.id) ?? [], issues);
  return issues;
}
