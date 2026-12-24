/**
 * 整集合成的「素材指纹」：只覆盖合成链路实际读取的字段，用来判断合成期间素材有没有变。
 *
 * 读集（逐函数核对）：
 * - timeline()：本集镜头的顺序（index）、finalVideo.path、dialog、speaker、characterIds、durationSec；
 *   以及全部出场角色的 name（配音按名字匹配说话人）与 voiceId（配音音色）；实测时长来自视频文件本身。
 * - encode()：只用 timeline 的产物（clips / cues / duration），不再读 project。
 * - assertMergeReady()：只是合成前的门禁，复核戳故意不进指纹——合成期间加一条审片意见、
 *   归档一张图都会让 deliveryStamp 变化，但这些不是素材，不该让几分钟的合成白花。
 * revision、reviewNotes、style、updatedAt 等与画面无关的字段一律不进指纹。
 */
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { DuanjuEpisode, DuanjuProject, DuanjuShot } from '@shared/duanju';

/** 按本集镜头顺序排好的素材视频绝对路径（checkSources 的产物，与 shots 一一对应） */
export type SourcePaths = readonly string[];

async function fileStamp(path: string): Promise<string> {
  const info = await stat(path).catch(() => null);
  return info ? `${info.size}:${Math.floor(info.mtimeMs)}` : 'missing';
}

/** 稳定指纹：字段按固定顺序序列化后 sha1；与对象键顺序、无关字段无关 */
export async function mergeFingerprint(
  project: DuanjuProject,
  episode: DuanjuEpisode,
  shots: readonly DuanjuShot[],
  paths: SourcePaths,
): Promise<string> {
  // 角色的名字与音色：全部角色都纳入。配音时说话人是按「名字」在全部角色里匹配出来的（对白文本里
  // 标注的名字、镜头的 speaker 字段，见 timeline.ts），不一定在本集镜头的 characterIds 内——旁白、画外音
  // 就是这种情况，只看 characterIds 会漏掉他们，合成期间改了他们的音色，旧成片照样被接受。
  // 逐镜头精确还原匹配结果要解析对白窗口，不值得：合成期间动过任何一个角色，就重新合成。
  const actors = (project.characters ?? [])
    .map((c) => ({ id: c.id, name: c.name.trim(), voice: c.voiceId?.trim() ?? '' }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const material = {
    episode: { id: episode.id, index: episode.index },
    shots: shots.map((s) => ({
      id: s.id,
      index: s.index,
      video: s.finalVideo?.path ?? null,
      dialog: s.dialog,
      speaker: s.speaker?.trim() ?? '',
      characterIds: [...(s.characterIds ?? [])],
      durationSec: s.durationSec ?? null,
    })),
    actors,
    files: await Promise.all(paths.map(fileStamp)),
  };
  return createHash('sha1').update(JSON.stringify(material)).digest('hex');
}
