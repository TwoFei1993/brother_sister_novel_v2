import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { DuanjuProject, DuanjuShot } from '@shared/duanju';
import { splitDialogSpeakers } from '@shared/duanju/dialog';
import { HttpError } from '../../../middleware/validate';

const run = promisify(execFile);

export interface Clip { path: string; audio: boolean; duration: number }
export interface Cue { start: number; end: number; text: string; name: string; shot: number; voice?: string }
export interface Timeline { clips: Clip[]; cues: Cue[]; duration: number; warnings: string[] }

export async function inspectMedia(path: string, tag: string, kind: 'audio' | 'video' = 'video'): Promise<Clip> {
  const { stdout } = await run('ffprobe', [
    '-v','error','-show_streams','-show_entries','stream=codec_type,duration:format=duration',
    '-of','default=noprint_wrappers=1',path,
  ], {timeout: 15000}).catch(() => { throw new HttpError(400, tag + ' 探测失败，请检查文件及 ffprobe'); });
  const section = stdout.split('codec_type=').find(s => s.startsWith(kind));
  const duration = Number(section?.match(/duration=([\d.]+)/)?.[1] ?? stdout.match(/duration=([\d.]+)\s*$/)?.[1]);
  if (!section || !Number.isFinite(duration) || duration <= 0) throw new HttpError(400, tag + ' 缺少有效媒体轨道或时长');
  return { path, duration, audio: stdout.includes('codec_type=audio') };
}

export async function checkSources(root: string, shots: DuanjuShot[]): Promise<string[]> {
  if (!shots.length) throw new HttpError(400, '本集没有分镜');
  const problems: string[] = [];
  const paths: string[] = [];
  for (const [i, shot] of shots.entries()) {
    const index = shot.index ?? i + 1;
    const label = 'S' + index;
    if (index !== i + 1) problems.push(`应为 S${i+1}，当前为 ${label}，请检查镜号`);
    const file = shot.finalVideo?.path;
    if (!file || !/^duanju\/videos\/[\w-]+\.(mp4|webm)$/.test(file)) {
      problems.push(label + ' 未上传或路径无效');
      continue;
    }
    const path = join(root, file);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile() || !info.size) problems.push(label + ' 文件丢失或为空');
    paths.push(path);
  }
  if (problems.length) throw new HttpError(400, '无法合成完整成片，请补齐：' + problems.join('，'));
  return paths;
}

export async function timeline(project: DuanjuProject, shots: DuanjuShot[], paths: string[]): Promise<Timeline> {
  const result: Timeline = { clips: [], cues: [], warnings: [], duration: 0 };
  for (const [i, shot] of shots.entries()) {
    const label = 'S' + shot.index;
    const clip = await inspectMedia(paths[i]!, label);
    const dur = clip.duration;
    if (shot.durationSec && Math.abs(dur - shot.durationSec) > Math.max(0.5, shot.durationSec * 0.05)) {
      throw new HttpError(400, `${label} 视频 ${dur.toFixed(2)} 秒，计划 ${shot.durationSec} 秒，请重新核对`);
    }
    result.clips.push(clip);
    const cast = project.characters ?? [];
    const sole = shot.characterIds?.length === 1 ? cast.find(c => c.id === shot.characterIds[0]) : undefined;
    const pairs = splitDialogSpeakers(shot.dialog ?? '', shot.speaker?.trim() || sole?.name || '');
    const units = pairs.reduce((sum, p) => sum + p.line.length, 0);
    // 拆镜预算预留每镜前两秒开口等待。保留原视频的环境声与动作。
    const lead = 2;
    const speaking = dur - lead;
    if (pairs.length && speaking <= 0) throw new HttpError(400, label + ' 未留出对白时间');
    let done = 0;
    for (const { name, line } of pairs) {
      const start = result.duration + lead + speaking * done / units;
      done += line.length;
      const end = result.duration + lead + speaking * done / units;
      const matches = name ? cast.filter(c => c.name.trim() === name) : [];
      if (matches.length > 1) throw new HttpError(400, label + ' 角色同名，请明确说话人：' + name);
      const speaker = matches[0];
      const voice = speaker?.voiceId?.trim();
      if (!voice && !clip.audio) throw new HttpError(400, label + ' 有对白但没有原音，请配置音色或上传有声视频');
      if (!voice) result.warnings.push(label + ' ' + (name || '未标说话人') + ' 未配置音色，保留原声，请核对');
      result.cues.push({ start, end, text:line, name, shot:shot.index, voice });
    }
    result.duration += dur;
  }
  return result;
}

function srtTime(sec: number): string {
  const ms = Math.round(sec * 1000);
  return [3600000, 60000, 1000].map((unit, i) => String(Math.floor(ms / unit) % (i ? 60 : Infinity))
    .padStart(2,'0')).join(':') + ',' + String(ms % 1000).padStart(3,'0');
}

export function subtitles(cues: Cue[]): string {
  return cues.map((c,i) => `${i+1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text.replace(/[\r\n]+/g, ' ')}\n`).join('\n');
}
