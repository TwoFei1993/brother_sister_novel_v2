/**
 * 分镜环节 · 帧参考图路由（从 prompts-storyboard.ts 拆出）
 * 单帧生图走参考生图通道时，决定 image1/2/3 各喂哪张归档图：
 * 角色定妆照特写 / 正面·侧面·背面全身图 / 场景图；按景别与逐角色朝向选路（v3 路由），
 * planFrameRefs 是调用点的单点收口（duo / tri / ref 三档）。
 */
import type { DuanjuCharacter, DuanjuProject, DuanjuShot } from '@shared/duanju';

/**
 * 镜头定妆照路径：出场角色中第一个有主参考图的（与 server 端 subjectRef 逻辑一致）。
 * 有值时该镜头分帧走 Qwen-Image-Edit-2511 参考生图通道（跨帧角色一致）。
 */
export function frameRefImage(shot: DuanjuShot, project: DuanjuProject): string | undefined {
  for (const cid of shot.characterIds) {
    const c = project.characters.find((x) => x.id === cid);
    const img = c?.sheetImages.find((i) => i.id === c.refImageId);
    if (img) return img.path;
  }
  return undefined;
}

/** 镜头场景图路径：关联场景的最新一张图（注入 2511 的 image2——跨帧场景一致）。 */
export function frameSceneImage(shot: DuanjuShot, project: DuanjuProject): string | undefined {
  if (!shot.sceneId) return undefined;
  const scene = project.scenes.find((s) => s.id === shot.sceneId);
  const imgs = scene?.images ?? [];
  return imgs.length > 0 ? imgs[imgs.length - 1].path : undefined;
}

/** 正面全身单图路径（三参考档 image2——锁身体/服装）：归档时 prompt 带【正面全身】前缀标记。
 *  取**最新**的一张（重出设定图会追加新图；取最早的会一直用旧画风的图，脸与身体画风割裂）。 */
export function frameBodyRefImage(shot: DuanjuShot, project: DuanjuProject): string | undefined {
  for (const cid of shot.characterIds) {
    const c = project.characters.find((x) => x.id === cid);
    const bodies = c?.sheetImages.filter((i) => i.prompt.startsWith('【正面全身】')) ?? [];
    const img = bodies[bodies.length - 1];
    if (img) return img.path;
  }
  return undefined;
}

/** 角色主参考（refImageId 指向的特写单图） */
function charAnchorImage(c: DuanjuCharacter | undefined): string | undefined {
  if (!c) return undefined;
  return c.sheetImages.find((i) => i.id === c.refImageId)?.path;
}

/** 该朝向最新的全身单图（归档 prompt 前缀【正面全身】/【侧面全身】/【背面全身】；取最新防旧画风割裂）。
 *  精确匹配该朝向，缺图返回 undefined（回退策略由调用方决定）。 */
export function charPoseImage(c: DuanjuCharacter | undefined, facing: 'front' | 'side' | 'back'): string | undefined {
  if (!c) return undefined;
  const mark = facing === 'back' ? '【背面全身】' : facing === 'side' ? '【侧面全身】' : '【正面全身】';
  const pool = c.sheetImages.filter((i) => i.prompt.startsWith(mark));
  return pool[pool.length - 1]?.path;
}

/** 角色在本帧的可见面（2026-12-10 v2 对照评审修正：按角色逐个判，不按整镜——
 *  「夜叉背对」不代表燕赤霞也背对；背面参考用在正面出镜的角色上没有收益还丢脸部依据）。
 *  判法：站位按「；」分句、画面格按句，取含角色名的子句，在名字后 10 字窗口内找朝向词（就近归属，
 *  防止同段里别的角色的「背对」污染）；窗口无命中 → front。 */
export function charFacing(
  c: Pick<DuanjuCharacter, 'name'>,
  shot: Pick<DuanjuShot, 'staging' | 'gridParts'>,
): 'front' | 'side' | 'back' {
  const clauses = [...(shot.staging ?? '').split(/[；;]/), ...(shot.gridParts ?? [])].filter((s) => s.includes(c.name));
  for (const s of clauses) {
    const at = s.indexOf(c.name);
    const window = s.slice(at, at + c.name.length + 10);
    if (/背对|背影|背面|背身/.test(window)) return 'back';
    if (/侧面|侧身|侧脸|侧对/.test(window)) return 'side';
  }
  return 'front';
}

/** 参考路由 v3（2026-12-11 判定性 A/B 后定稿——夜叉真背影镜实测：背影主要由提示词决定，
 *  背面参考喂背对角色无害略有益；正面全身参考会让露脸主角的脸降级（美颜感、多出道具）。
 *  规则：近景/特写 → 锚点特写；角色背对镜头 → 背面全身（缺图回退锚点）；其余 → 锚点特写。 */
export function charRouteRef(
  c: DuanjuCharacter | undefined,
  shot: Pick<DuanjuShot, 'staging' | 'gridParts' | 'shotSize'>,
): string | undefined {
  const closeUp = shot.shotSize === '近景' || shot.shotSize === '特写';
  const anchor = charAnchorImage(c);
  if (closeUp) return anchor;
  const facing = c ? charFacing(c, shot) : 'front';
  if (facing === 'back') return charPoseImage(c, 'back') ?? anchor;
  return anchor;
}

export type FrameRefMode = 'duo' | 'tri' | 'ref';

export interface FrameRefPlan {
  /** image1 恒=主角色（或双人 A）定妆照特写 */
  refImagePath: string;
  /** image2：duo=B 角色特写 / tri=正面全身；ref 无 */
  secondRefPath?: string;
  /** 场景图：duo/tri 占 image3，ref 占 image2 */
  sceneRefPath?: string;
  mode: FrameRefMode;
  duo?: { aName: string; bName: string };
}

/**
 * 帧参考档位统一规划（调用点单点收口——替代散装 helper 组合判断）：
 * 双人（前两个出场角色都有参考）> 三参考（单人+有全身图）> 双参考（单人特写+场景）。
 * 2026-12-10 路由升级：近景/特写用锚点特写（脸主导），中远景按镜头朝向用正/侧/背全身图（衣服主导）。
 */
export function planFrameRefs(shot: DuanjuShot, project: DuanjuProject): FrameRefPlan | undefined {
  const chars = shot.characterIds
    .map((cid) => project.characters.find((c) => c.id === cid))
    .filter((c): c is DuanjuCharacter => !!c);
  const sceneRefPath = frameSceneImage(shot, project);
  const [a, b] = chars;
  const aImg = charRouteRef(a, shot);
  // 双人：两个角色都有可用参考——image1=A 路由参考、image2=B 路由参考（各自按景别/朝向）
  if (chars.length >= 2 && aImg && charRouteRef(b, shot)) {
    return {
      refImagePath: aImg,
      secondRefPath: charRouteRef(b, shot),
      sceneRefPath,
      mode: 'duo',
      duo: { aName: a!.name, bName: b!.name },
    };
  }
  if (aImg) {
    const body = frameBodyRefImage(shot, project);
    return {
      refImagePath: aImg,
      ...(body ? { secondRefPath: body } : {}),
      sceneRefPath,
      mode: body ? 'tri' : 'ref',
    };
  }
  return sceneRefPath ? { refImagePath: '', sceneRefPath, mode: 'ref' } : undefined;
}
