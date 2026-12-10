/**
 * 短剧项目 API（实施计划 T1.5/T2.7）：project 读写 + 生图
 *
 * project.json 与 work.json 独立 revision（同一把 per-work 写锁，server 侧保证）。
 * PATCH 返回更新后的全量 project（revision+1），调用方以此刷新本地状态。
 */
import { apiFetch } from './client';
import { setCharacterMainRef } from './duanjuMainRef';
import type { BuiltFromHint, DuanjuPatch, DuanjuProject, StoredImage } from '@shared/duanju';
import { generateImageOnComfy, loadComfyConfig } from '../features/duanju/lib/comfy';
import { composeCharacterSheet, cropTriViewSlots } from '../features/duanju/lib/comfyCompose';
import { characterSheetSplitPrompts } from '../features/duanju/lib/prompts/prompts-image';
import { validateImagePrompt } from '../features/duanju/lib/prompts/prompts-image-rules';
// 本地 ComfyUI 尺寸档（2026-11-10 实测定稿：设定图/场景横版、分帧竖屏、锚点 4:5）——与试验台共用同一组尺寸
import { comfySizeFor } from '../features/duanju/lib/lab/aspects';
import { useSettingsStore } from '../stores/settings';

export async function getDuanjuProject(workId: string): Promise<DuanjuProject> {
  return apiFetch<DuanjuProject>(`/api/works/${workId}/duanju`);
}

export async function patchDuanjuProject(workId: string, patch: DuanjuPatch): Promise<DuanjuProject> {
  return apiFetch<DuanjuProject>(`/api/works/${workId}/duanju`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/** 便捷：读取当前 revision 后提交局部字段（409 由调用方处理提示刷新） */
export async function patchDuanju(
  workId: string,
  revision: number,
  fields: Partial<Omit<DuanjuPatch, 'revision'>>,
): Promise<DuanjuProject> {
  return patchDuanjuProject(workId, { revision, ...fields });
}

// ---------- 生图（Phase 2，共识 D1/D6） ----------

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
 * 设定图双段生成（版式硬规定 v3 + 参考图修正）：三视图 + 头像特写按同比例 8MP 档生成
 * （704×1024 → 2240×3264、1344×1024 → 3104×2368，面积对齐 7.2MP 分镜档；2026-11-27 用户裁定全通道 8MP）
 * → 版式合成图 2048×1024（人看，大源自动缩放入槽）+ **特写单图单独归档并设为主参考**（AI 参考用——
 * 2511 参考生图的定妆照必须是单主体干净图；版式拼图（多只猫/多人）会让参考通道理解混乱跨帧漂移）。
 * 特写主参考以生成原分辨率归档：分镜参考通道拿到的底图从 704×1024 升到 2240×3264。
 */
async function generateCharacterSheetLocal(
  workId: string,
  input: GenerateImageInput,
  genHint?: BuiltFromHint,
): Promise<{ image: StoredImage; project: DuanjuProject }> {
  const cfg = loadComfyConfig();
  if (!cfg.url.trim()) throw new Error('本地 ComfyUI 未配置地址——请到设置页「本地引擎」填写并保存');
  const split = input.sheetSplit;
  if (!split) throw new Error('设定图双段生成缺少角色数据（style/name/profile）');
  const { portrait, triView } = characterSheetSplitPrompts(split.style, split.name, split.profile);
  const seed = () => Math.floor(Math.random() * 2_147_483_647);
  const [portraitBlob, triViewBlob] = await Promise.all([
    generateImageOnComfy(cfg, { prompt: portrait, width: 2240, height: 3264, seed: seed() }),
    generateImageOnComfy(cfg, { prompt: triView, width: 3104, height: 2368, seed: seed() }),
  ]);
  // ① 特写单图先归档（单主体干净图——分镜参考通道的定妆照）
  const upKind = assertUploadKind(input.kind);
  const portraitFile = new File([portraitBlob], 'comfy-portrait.png', { type: 'image/png' });
  const { image: portraitImg, project: afterPortrait } = await uploadDuanjuImageFile(
    workId,
    upKind,
    input.refId,
    portraitFile,
    { prompt: input.prompt, source: 'comfy', builtFromHint: genHint },
  );
  // ② 版式合成图随后归档（人看的完整设定图）
  const blob = await composeCharacterSheet(portraitBlob, triViewBlob);
  const file = new File([blob], 'comfy-sheet.png', { type: 'image/png' });
  await uploadDuanjuImageFile(workId, upKind, input.refId, file, {
    prompt: input.prompt,
    source: 'comfy',
    builtFromHint: genHint,
  });
  // ②' 正/侧/背全身三格归档（2026-12-10 修：旧版只裁中间格当「正面全身」，实测拿到的是侧面——
  //     背影/侧面镜头服装漂移的直接来源。现三格全裁按【正面全身】/【侧面全身】/【背面全身】标记，
  //     frameBodyRefImage 按镜头朝向选图；近景/特写仍用锚点特写（脸看特写、衣服拿全身对——即梦工作流对照）
  try {
    const crops = await cropTriViewSlots(triViewBlob);
    const poseMarks: Array<[Blob, string]> = [
      [crops.front, '【正面全身】'],
      [crops.side, '【侧面全身】'],
      [crops.back, '【背面全身】'],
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
    /* 裁剪失败不阻塞设定图产出——分镜回退双参考 */
  }
  // ③ 主参考显式指向特写单图（server 首图逻辑只在 refImageId 为空时生效，覆盖不了存量）
  // 注意：不能沿用归档合成图那次返回的 revision——其后「正面全身」又归档了一次，revision 已 +1，必然 409（旧写法静默吞掉，主参考停留在旧图）
  const project = await setCharacterMainRef(workId, input.refId, portraitImg.id);
  return { image: portraitImg, project };
}

/**
 * 生图单点收口（5 个调用场景共用）：comfy 通道浏览器直连本地 ComfyUI（免费，H3-Image 每张 1.5–8 分钟），
 * 生成 blob 经回流端点归档落库；云端通道走 server API（原路径不动，作降级选项）。
 */

/** P2 修复：发起生成时（浏览器侧）的上游态快照 hint——动态 import 防循环依赖。
 *  episodeScriptAt：本集分集剧本当时的更新时刻（没有记 0）——待刷新判定用（设计共识 3.5） */
async function upstreamHintAtStart(shotId?: string): Promise<BuiltFromHint | undefined> {
  if (!shotId) return undefined;
  const { useDuanjuStore } = await import('../features/duanju/store');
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

/** 转存产物访问地址（GET 路由带 cookie 鉴权；<img> 直接可用——同源携带） */
export function duanjuFileUrl(workId: string, path: string): string {
  // path 形如 duanju/images/xx.png → 取文件名段
  const name = path.split('/').pop() ?? '';
  return `/api/works/${workId}/duanju/files/${name}`;
}

// ---------- 成品视频回传（Phase 4，共识 D10） ----------

export async function uploadDuanjuVideo(
  workId: string,
  shotId: string,
  file: File,
): Promise<DuanjuProject> {
  const form = new FormData();
  form.append('shotId', shotId);
  form.append('file', file);
  const r = await apiFetch<{ project: DuanjuProject }>(`/api/works/${workId}/duanju/videos`, {
    method: 'POST',
    body: form,
  });
  return r.project;
}

/** 外部生图回流（豆包/即梦 web 免费生成后上传归档为设定图/场景图；亦承接本地 ComfyUI 产物归档） */
export async function uploadDuanjuImageFile(
  workId: string,
  kind: 'character' | 'outfit' | 'scene' | 'frame' | 'prop',  // C3：prop 道具图通道（与 server upload 枚举对齐）
  refId: string,
  file: File,
  opts?: { frameIndex?: number; prompt?: string; source?: 'comfy'; builtFromHint?: BuiltFromHint },
): Promise<{ image: StoredImage; project: DuanjuProject }> {
  const form = new FormData();
  form.append('kind', kind);
  // P2 修复：comfy 通道生成在浏览器进行——随上传带回「发起生成时」的上游态（生成期间上游变更不再被洗白）
  if (opts?.builtFromHint) form.append('builtFromHint', JSON.stringify(opts.builtFromHint));
  form.append('refId', refId);
  form.append('file', file);
  if (opts?.frameIndex) form.append('frameIndex', String(opts.frameIndex));
  if (opts?.prompt) form.append('prompt', opts.prompt);
  if (opts?.source) form.append('source', opts.source);
  return apiFetch<{ image: StoredImage; project: DuanjuProject }>(
    `/api/works/${workId}/duanju/images/upload`,
    { method: 'POST', body: form },
  );
}

// ---------- 分镜帧 VLM 质检（P3：glm-4v 免费档，身份漂移自动哨兵） ----------

export interface QcFrameResult {
  score: number;
  verdict: string;
  issues: string[];
  raw?: string;
}

/** 分镜帧 vs 定妆照身份一致性打分（server 调智谱 glm-4v-flash；0-100，<70 建议重roll） */
export async function qcDuanjuFrame(workId: string, refPath: string, framePath: string): Promise<QcFrameResult> {
  const r = await apiFetch<QcFrameResult>(`/api/works/${workId}/duanju/qc-frame`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refPath, framePath }),
  });
  return r;
}
