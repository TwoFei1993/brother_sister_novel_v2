import type { BuiltFromHint, DuanjuProject, SpendEntry, StoredImage } from '@shared/duanju';
import { HttpError } from '../../../middleware/validate';
import { withWorkLock } from '../../../middleware/writer';
import { readJson, writeJsonAtomic } from '../../../storage/store';
import { duanjuFile } from '../project';

/** 计算单份快照（纯函数）：优先用生成前态 hint（P2 修复：生成期间上游变更不再被洗白），缺省当前态 */
function buildSnapshot(
  project: DuanjuProject,
  shot: import('@shared/duanju').DuanjuShot,
  hint?: BuiltFromHint,
): import('@shared/duanju').BuiltFrom {
  const charAt: Record<string, number> = {};
  for (const cid of shot.characterIds) {
    const hinted = hint?.charAt?.[cid];
    if (hinted !== undefined) charAt[cid] = hinted;
    else {
      const c = project.characters.find((x) => x.id === cid);
      if (c) charAt[cid] = c.updatedAt;
    }
  }
  const sceneAt: Record<string, number> = {};
  if (shot.sceneId) {
    const hinted = hint?.sceneAt?.[shot.sceneId];
    if (hinted !== undefined) sceneAt[shot.sceneId] = hinted;
    else {
      const s = project.scenes.find((x) => x.id === shot.sceneId);
      if (s) sceneAt[s.id] = s.updatedAt;
    }
  }
  // 本集分集剧本的时刻快照：出图时本集有剧本记其时刻（生成前态优先），没有记 0（待刷新判定用）
  const episodeScriptAt = hint?.episodeScriptAt ?? project.episodes.find((e) => e.id === shot.episodeId)?.scriptUpdatedAt ?? 0;
  return { scriptAt: hint?.scriptAt ?? project.script.updatedAt, charAt, sceneAt, episodeScriptAt };
}

/** 镜级快照写入（保留既有 frameSnapshots） */
function snapshotBuiltFrom(
  project: DuanjuProject,
  shot: import('@shared/duanju').DuanjuShot,
  hint?: BuiltFromHint,
): void {
  shot.builtFrom = { ...buildSnapshot(project, shot, hint), frameSnapshots: shot.builtFrom?.frameSnapshots };
}

/** spendLog 追加 + cap（成本仪表盘事实源） */
function appendSpend(project: DuanjuProject, kind: SpendEntry['kind'], refId: string, note?: string): void {
  const entry: SpendEntry = { ts: Date.now(), kind, refId, ...(note ? { note } : {}) };
  project.spendLog = [...(project.spendLog ?? []), entry].slice(-5000);
}

/** 持锁落图：character/scene 追加；shot 替换 gridImage（旧模式）；frame 挂/换帧 + rolls+1。spendNote 覆盖记账备注（本地免费图标注豁免成本估算） */
export async function attachImage(
  id: string,
  kind: 'character' | 'outfit' | 'scene' | 'shot' | 'frame' | 'prop',
  refId: string,
  image: StoredImage,
  frameIndex?: number,
  spendNote?: string,
  hint?: BuiltFromHint,
): Promise<DuanjuProject> {
  return withWorkLock(id, async () => {
    const project = await readJson<DuanjuProject>(duanjuFile(id));
    if (!project) throw new HttpError(404, '短剧项目不存在');
    const now = Date.now();
    if (kind === 'character') {
      const char = project.characters.find((c) => c.id === refId);
      if (!char) throw new HttpError(404, '角色不存在');
      // readJson 不走 zod（.default 不生效）——旧版数据缺数组字段时兜底，防已花钱的图归档失败（P2 修复）
      (char.sheetImages ??= []).push(image);
      if (!char.refImageId) char.refImageId = image.id; // 首图自动设为主参考图
      char.updatedAt = now;
    } else if (kind === 'outfit') {
      // 服装库白底商品图（B5 闭环）：挂角色 outfitImages
      const char = project.characters.find((c) => c.id === refId);
      if (!char) throw new HttpError(404, '角色不存在');
      (char.outfitImages ??= []).push(image);
      char.updatedAt = now;
    } else if (kind === 'scene') {
      const scene = project.scenes.find((s) => s.id === refId);
      if (!scene) throw new HttpError(404, '场景不存在');
      (scene.images ??= []).push(image);
      scene.updatedAt = now;
    } else if (kind === 'prop') {
      // C3 道具图通道：落 props[].images + bump updatedAt（帧/视频 prompt 文字锚点之外的可选图参考）
      const prop = (project.props ?? []).find((x) => x.id === refId);
      if (!prop) throw new HttpError(404, '道具不存在');
      (prop.images ??= []).push(image);
      prop.updatedAt = now;
    } else {
      const shot = project.shots.find((s) => s.id === refId);
      if (!shot) throw new HttpError(404, '镜头不存在');
      if (kind === 'frame') {
        if (!frameIndex) throw new HttpError(400, 'frameIndex 缺失');
        const frames = shot.frames ?? [];
        const prev = frames.find((f) => f.index === frameIndex);
        shot.frames = [
          ...frames.filter((f) => f.index !== frameIndex),
          { index: frameIndex, image, rolls: (prev?.rolls ?? -1) + 1 },
        ].sort((a, b) => a.index - b.index);
        // P2 修复：帧级独立快照——单帧重roll只刷该帧，不再洗白其余帧的 stale；
        // 首帧落地时初始化镜级快照，后续帧仅写自己的 frameSnapshots 条目
        const snap = buildSnapshot(project, shot, hint);
        if ((shot.frames?.length ?? 0) <= 1) {
          shot.builtFrom = { ...snap, frameSnapshots: { [String(frameIndex)]: snap } };
        } else {
          shot.builtFrom = {
            ...shot.builtFrom,
            frameSnapshots: { ...shot.builtFrom?.frameSnapshots, [String(frameIndex)]: snap },
          };
        }
      } else {
        shot.gridImage = image; // 旧整图模式（兼容保留）
        snapshotBuiltFrom(project, shot, hint);
      }
      shot.updatedAt = now;
    }
    appendSpend(project, kind, refId, spendNote ?? (frameIndex ? `frame-${frameIndex}` : undefined));
    project.updatedAt = now;
    // 与 project PATCH 语义同步 +1，保证客户端拿最新态
    project.revision += 1;
    await writeJsonAtomic(duanjuFile(id), project);
    return project;
  });
}
