/**
 * 短剧生图（自 client/src/api/duanju.ts 拆出，Phase 2，共识 D1/D6）：
 * - GenerateImageInput / imageProviderForApi：生图输入与通道选择
 * - generateDuanjuImage：生图单点收口（comfy 本地直连回流 / 云端走 server API）
 * - generateFrameWithRef / generateCharacterSheetLocal：本地 ComfyUI 专用路径（分帧参考生图 / 四格设定图）
 */
import { apiFetch } from '../client';
import { setCharacterMainRef } from '../duanjuMainRef';
import type { BuiltFromHint, DuanjuProject, StoredImage } from '@shared/duanju';
import { generateImageOnComfy, loadComfyConfig } from '../../features/duanju/lib/comfy';
import { cropQuadSheetSlots } from '../../features/duanju/lib/comfyCompose';
import { characterQuadSheetPrompt } from '../../features/duanju/lib/prompts/prompts-image';
import { validateImagePrompt } from '../../features/duanju/lib/prompts/prompts-image-rules';
// 本地 ComfyUI 尺寸档（2026-11-10 实测定稿：设定图/场景横版、分帧竖屏、锚点 4:5）——与试验台共用同一组尺寸
import { comfySizeFor } from '../../features/duanju/lib/lab/aspects';
import { useSettingsStore } from '../../stores/settings';
import { duanjuFileUrl, uploadDuanjuImageFile } from './upload';

export interface GenerateImageInput {
  kind: 'character' | 'outfit' | 'scene' | 'shot' | 'frame' | 'prop';
  refId: string;
  prompt: string;
  aspectRatio?: string;
  /** 角色参考图 id（保持人物一致；缺省用角色当前主参考图） */
  refImageId?: string;
  /** 生图通道（comfy=本地 ComfyUI 免费（H3-Image，每张 1.5–8 分钟） / zhipu=GLM-Image 文字强 / seedream=火山 Seedream 质量顶级；缺省按用户设置或 comfy） */
  provider?: 'zhipu' | 'seedream' | 'comfy';
  /** 分帧号（kind='frame' 必填 1-4） */
  frameIndex?: number;
  /** 设定图双段合成的原始数据（仅 comfy 通道用；云端 schema strictObject 会拒，透传前剥离） */
  sheetSplit?: { style: string; name: string; profile: string };
  /** 角色定妆照路径（分镜参考生图通道用：comfy+frame 时走 Qwen-Image-Edit-2511 参考图编辑） */
  refImagePath?: string;
  /** 正面全身单图路径（三参考档 image2——锁身体/服装；角色无此图时自动回退双参考） */
  bodyRefPath?: string;
  /** 场景图路径（分镜参考通道 image2：镜头关联场景的最新场景图，跨帧场景一致） */
  sceneRefPath?: string;
}

/**
 * 生图通道读取 helper：store 的 imageProvider 保留 minimax（旧存储兼容），
 * 对外统一收敛为三通道（minimax 通道已移除——按迁移语义落到 comfy）。
 */
export function imageProviderForApi(): GenerateImageInput['provider'] {
  const p = useSettingsStore.getState().llmPrefs.imageProvider;
  if (p === 'zhipu' || p === 'seedream' || p === 'comfy') return p;
  return 'comfy';
}

/** P2-12：upload 端点 kind 枚举不含 'shot'（旧整图模式）——收窄并给人话报错 */
function assertUploadKind(kind: GenerateImageInput['kind']): 'character' | 'outfit' | 'scene' | 'frame' | 'prop' {
  if (kind === 'shot') throw new Error('旧整图模式已由分帧替代——分镜请按帧生成');
  return kind;
}

/**
 * 分镜帧参考生图（Qwen-Image-Edit-2511 双参考）：定妆照注入 <<REF>>（image1 锁角色）
 * + 场景图注入 <<SCENE_REF>>（image2 锁场景）+ 分镜指令 <<PROMPT>> → Lightning 4 步出图。
 */
async function generateFrameWithRef(
  workId: string,
  input: GenerateImageInput,
  genHint?: BuiltFromHint,
): Promise<{ image: StoredImage; project: DuanjuProject }> {
  const cfg = loadComfyConfig();
  if (!cfg.url.trim()) throw new Error('本地 ComfyUI 未配置地址——请到设置页「本地引擎」填写并保存');
  // 定妆照：server 产物经同源 fetch 取 blob → 上传 ComfyUI input 目录
  const refRes = await fetch(duanjuFileUrl(workId, input.refImagePath!));
  if (!refRes.ok) throw new Error(`定妆照读取失败（HTTP ${refRes.status}）——角色需先生成设定图`);
  const refBlob = await refRes.blob();
  // 场景图（可选）：镜头关联场景有图则注入（双参考档 image2 / 三参考档 image3）
  let sceneRefBlob: Blob | undefined;
  if (input.sceneRefPath) {
    const sceneRes = await fetch(duanjuFileUrl(workId, input.sceneRefPath));
    if (sceneRes.ok) sceneRefBlob = await sceneRes.blob();
  }
  // 正面全身单图（可选，三参考档）：有则 image2 锁身体/服装——身份+身体+场景三重锁定
  let bodyRefBlob: Blob | undefined;
  if (input.bodyRefPath) {
    const bodyRes = await fetch(duanjuFileUrl(workId, input.bodyRefPath));
    if (bodyRes.ok) bodyRefBlob = await bodyRes.blob();
  }
  // 出图提示词机检（告警不阻塞）：否定词根 / 夸张表情词 / 「图N」超过实际喂入的参考图数
  const promptIssues = validateImagePrompt(input.prompt, { refCount: 1 + (bodyRefBlob ? 1 : 0) + (sceneRefBlob ? 1 : 0) });
  if (promptIssues.length > 0) console.warn('[出图提示词机检]', promptIssues.join(' | '));
  const blob = await generateImageOnComfy(cfg, {
    prompt: input.prompt,
    width: 0,
    height: 0,
    seed: Math.floor(Math.random() * 2_147_483_647),
    refBlob,
    bodyRefBlob,
    sceneRefBlob,
    workflow: 'qwen-edit-2511',
  });
  const file = new File([blob], 'comfy-frame.png', { type: blob.type || 'image/png' });
  return uploadDuanjuImageFile(workId, assertUploadKind(input.kind), input.refId, file, {
    frameIndex: input.frameIndex,
    prompt: input.prompt,
    source: 'comfy',
    builtFromHint: genHint,
  });
}

/**
 * 设定图生成（2026-12-11 v4：田字四格单次生成，替代双段）：
 * 一张 2752×2752（面积对齐 7.2MP 分镜档，2026-11-27 用户裁定全通道 8MP）出
 * 上排正/侧胸像特写 + 下排正/背全身——覆盖参考路由 v3 全部图型，GPU 时间约为双段的一半。
 * 裁格后逐张归档：正脸特写为主参考（单主体干净图，2511 参考生图纪律——版式拼图会让参考通道跨帧漂移），
 * 其余三格按【侧面特写】/【正面全身】/【背面全身】标记（frameBodyRefImage 按前缀+朝向选图）；
 * 四格原图整张归档当卡面。裁格失败时整图兜底归档并设为主参考，不阻塞出图。
 */
async function generateCharacterSheetLocal(
  workId: string,
  input: GenerateImageInput,
  genHint?: BuiltFromHint,
): Promise<{ image: StoredImage; project: DuanjuProject }> {
  const cfg = loadComfyConfig();
  if (!cfg.url.trim()) throw new Error('本地 ComfyUI 未配置地址——请到设置页「本地引擎」填写并保存');
  const split = input.sheetSplit;
  if (!split) throw new Error('设定图生成缺少角色数据（style/name/profile）');
  const prompt = characterQuadSheetPrompt(split.style, split.name, split.profile);
  const blob = await generateImageOnComfy(cfg, {
    prompt,
    width: 2752,
    height: 2752,
    seed: Math.floor(Math.random() * 2_147_483_647),
  });
  const upKind = assertUploadKind(input.kind);
  // ① 主参考：上排左格正脸特写裁出归档（脸看特写、衣服拿全身对——即梦工作流对照）
  let mainImg: StoredImage;
  try {
    const crops = await cropQuadSheetSlots(blob);
    const portraitFile = new File([crops.frontCloseup], 'comfy-portrait.png', { type: 'image/png' });
    const archived = await uploadDuanjuImageFile(workId, upKind, input.refId, portraitFile, {
      prompt: `【正面特写】${input.prompt}`,
      source: 'comfy',
      builtFromHint: genHint,
    });
    mainImg = archived.image;
    const poseMarks: Array<[Blob, string]> = [
      [crops.sideCloseup, '【侧面特写】'],
      [crops.frontFull, '【正面全身】'],
      [crops.backFull, '【背面全身】'],
    ];
    for (const [poseBlob, mark] of poseMarks) {
      const poseFile = new File([poseBlob], `comfy-${mark.slice(1, 3)}.png`, { type: 'image/png' });
      await uploadDuanjuImageFile(workId, upKind, input.refId, poseFile, {
        prompt: `${mark}${input.prompt}`,
        source: 'comfy',
        builtFromHint: genHint,
      });
    }
  } catch {
    /* 裁格失败：整图兜底归档并当主参考——分镜回退双参考 */
    const fallback = new File([blob], 'comfy-sheet.png', { type: 'image/png' });
    const archived = await uploadDuanjuImageFile(workId, upKind, input.refId, fallback, {
      prompt: input.prompt,
      source: 'comfy',
      builtFromHint: genHint,
    });
    mainImg = archived.image;
  }
  // ② 卡面：四格原图整张归档（人看的完整设定图）
  const cardFile = new File([blob], 'comfy-sheet.png', { type: 'image/png' });
  await uploadDuanjuImageFile(workId, upKind, input.refId, cardFile, {
    prompt: input.prompt,
    source: 'comfy',
    builtFromHint: genHint,
  });
  // ③ 主参考显式指向特写单图（server 首图逻辑只在 refImageId 为空时生效，覆盖不了存量）
  // 注意：不能用归档过程返回的 revision——其后多次归档 revision 已前进，沿用必 409（旧写法静默吞掉）
  const project = await setCharacterMainRef(workId, input.refId, mainImg.id);
  return { image: mainImg, project };
}

/**
 * 生图单点收口（5 个调用场景共用）：comfy 通道浏览器直连本地 ComfyUI（免费，H3-Image 每张 1.5–8 分钟），
 * 生成 blob 经回流端点归档落库；云端通道走 server API（原路径不动，作降级选项）。
 */

/** P2 修复：发起生成时（浏览器侧）的上游态快照 hint——动态 import 防循环依赖。
 *  episodeScriptAt：本集分集剧本当时的更新时刻（没有记 0）——待刷新判定用（设计共识 3.5） */
async function upstreamHintAtStart(shotId?: string): Promise<BuiltFromHint | undefined> {
  if (!shotId) return undefined;
  const { useDuanjuStore } = await import('../../features/duanju/store');
  const p = useDuanjuStore.getState().project;
  if (!p) return undefined;
  const shot = p.shots.find((sh) => sh.id === shotId);
  if (!shot) return undefined;
  return {
    scriptAt: p.script.updatedAt,
    charAt: Object.fromEntries(
      shot.characterIds
        .map((cid) => {
          const c = p.characters.find((x) => x.id === cid);
          return c ? [cid, c.updatedAt] : null;
        })
        .filter((e): e is [string, number] => e !== null),
    ),
    sceneAt: shot.sceneId
      ? { [shot.sceneId]: p.scenes.find((x) => x.id === shot.sceneId)?.updatedAt ?? 0 }
      : {},
    episodeScriptAt: p.episodes.find((e) => e.id === shot.episodeId)?.scriptUpdatedAt ?? 0,
  };
}

export async function generateDuanjuImage(
  workId: string,
  input: GenerateImageInput,
): Promise<{ image: StoredImage; project: DuanjuProject }> {
  const provider = input.provider ?? useSettingsStore.getState().llmPrefs.imageProvider ?? 'comfy';
  // 生成前一次性取上游态（本函数所有生成路径共用；comfy 分流的上传带回、server 端写入帧级快照）
  const genHint = await upstreamHintAtStart(input.refId);
  if (provider !== 'comfy') {
    // 云端路径：把有效 provider 显式带给 server；本地专用字段 strictObject 前剥离
    const { sheetSplit: _split, refImagePath: _ref, sceneRefPath: _sceneRef, ...cloudInput } = input;
    return apiFetch<{ image: StoredImage; project: DuanjuProject }>(
      `/api/works/${workId}/duanju/images`,
      { method: 'POST', body: JSON.stringify({ ...cloudInput, provider }) },
    );
  }
  if (input.kind === 'character' && input.sheetSplit) {
    return generateCharacterSheetLocal(workId, input, genHint);
  }
  if (input.kind === 'frame' && input.refImagePath) {
    return generateFrameWithRef(workId, input, genHint);
  }
  const cfg = loadComfyConfig();
  if (!cfg.url.trim()) throw new Error('本地 ComfyUI 未配置地址——请到设置页「本地引擎」填写并保存');
  const { width, height } = comfySizeFor(input.kind, input.aspectRatio);
  const blob = await generateImageOnComfy(cfg, {
    prompt: input.prompt,
    width,
    height,
    seed: Math.floor(Math.random() * 2_147_483_647),
  });
  const file = new File([blob], 'comfy.png', { type: blob.type || 'image/png' });
  return uploadDuanjuImageFile(workId, assertUploadKind(input.kind), input.refId, file, {
    frameIndex: input.frameIndex,
    prompt: input.prompt,
    source: 'comfy',
    builtFromHint: genHint,
  });
}
