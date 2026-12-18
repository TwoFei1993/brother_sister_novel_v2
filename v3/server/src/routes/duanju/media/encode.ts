import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { HttpError } from '../../../middleware/validate';
import { checkMediaSpace, isDiskFull, publishMedia, SPACE_ERROR } from '../../../storage/media';
import { synthesizeMinimaxAudio } from '../../tts';
import { inspectMedia, subtitles, type Timeline } from './timeline';

const run = promisify(execFile);
const audio = 'aformat=sample_rates=48000:channel_layouts=stereo';
const fade = 'afade=t=in:d=0.03,areverse,afade=t=in:d=0.03,areverse,loudnorm=I=-16:TP=-1.5:LRA=11';
const subs = "subtitles=filename=subs.srt:force_style='FontName=Microsoft YaHei,FontSize=11,Outline=2,MarginV=40'";

async function voices(plan: Timeline, dir: string) {
  const tracks: Array<{file:string; tempo:number; start:number; end:number}> = [];
  for (const cue of plan.cues) {
    if (!cue.voice) continue;
    const tag = `S${cue.shot} ${cue.name}`;
    const file = `tts-${tracks.length}.mp3`;
    await checkMediaSpace(dir, 1024 * 1024);
    const mp3 = await synthesizeMinimaxAudio(cue.text, cue.voice).catch(err => {
      if (isDiskFull(err)) throw err;
      throw new HttpError(502, tag + ' 配音失败，请检查音色及配音通道后重试');
    });
    const path = join(dir,file);
    await writeFile(path, mp3);
    const track = await inspectMedia(path, tag, 'audio');
    const tempo = Math.max(1, track.duration / (cue.end - cue.start));
    if (tempo > 1.4) throw new HttpError(400, tag + ' 配音过长，请缩短台词或延长镜头');
    tracks.push({ file, tempo, start:cue.start, end:cue.end });
  }
  return tracks;
}

/** 逐镜归一后再拼接，禁止丢弃无音轨或不同分辨率的镜头。 */
export async function encode(plan: Timeline, dir: string, output: string): Promise<number> {
  await writeFile(join(dir,'subs.srt'), subtitles(plan.cues));
  const tracks = await voices(plan,dir);
  const filters: string[] = [];
  const sources: string[] = [];
  for (const [i, clip] of plan.clips.entries()) {
    filters.push(`[${i}:v:0]setpts=PTS-STARTPTS,scale=1080:1890:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
      `pad=1080:1890:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p[v${i}]`);
    const sound = clip.audio ? `[${i}:a:0]asetpts=PTS-STARTPTS,${audio},apad` : 'anullsrc=r=48000:cl=stereo';
    filters.push(`${sound},atrim=duration=${clip.duration}[a${i}]`);
    sources.push(`[v${i}][a${i}]`);
  }
  filters.push(`${sources.join('')}concat=n=${sources.length}:v=1:a=1[picture][original]`);
  filters.push(`[picture]${plan.cues.length ? subs : 'null'}[v]`);
  if (tracks.length) {
    // 配音区间关闭原声，避免原台词与新语音同时发声。其它区间保留原声。
    const muted = tracks.map(t => `between(t,${t.start},${t.end})`).join('+');
    filters.push(`[original]volume=0:enable='${muted}'[bg]`);
    for (const [i,t] of tracks.entries()) {
      filters.push(`[${sources.length+i}:a:0]${audio},atempo=${t.tempo},atrim=duration=${t.end-t.start},` +
        `asetpts=PTS-STARTPTS,adelay=${Math.round(t.start*1000)}:all=1[d${i}]`);
    }
    filters.push(`[bg]${tracks.map((_,i)=>`[d${i}]`).join('')}amix=inputs=${tracks.length+1}:duration=first:normalize=0,${fade}[a]`);
  } else filters.push(`[original]${fade}[a]`);
  await writeFile(join(dir,'filters.txt'), filters.join(';\n'));
  const args = [
    '-v','error','-xerror','-y',
    ...plan.clips.flatMap(c=>['-i',resolve(c.path)]),
    ...tracks.flatMap(t=>['-i',t.file]),
    '-filter_complex_script','filters.txt','-map','[v]','-map','[a]',
    '-c:v','libx264','-crf','18','-preset','fast','-c:a','aac','-b:a','192k',
  ];
  await publishMedia(output, async temp => {
    try {
      await run('ffmpeg', [...args,resolve(temp)], {cwd:dir, timeout:600000, maxBuffer:8388608});
    } catch (err) {
      if (isDiskFull(err) || (err instanceof Error && /no space left on device|disk quota exceeded/i.test(err.message))) {
        throw new HttpError(507, SPACE_ERROR);
      }
      throw new HttpError(500, '转码失败，请检查镜头文件、解码器及字幕滤镜');
    }
    const out = await inspectMedia(temp,'合成成片');
    if (!out.audio || Math.abs(out.duration - plan.duration) > Math.max(0.25, plan.clips.length / 24)) {
      throw new HttpError(500,'成片音轨或总时长异常，已保留原成片');
    }
  });
  return tracks.length;
}
