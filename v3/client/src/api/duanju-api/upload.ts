/**
 * 短剧产物文件访问与上传回流（自 client/src/api/duanju.ts 拆出）：
 * - duanjuFileUrl：转存产物访问地址
 * - uploadDuanjuVideo：成品视频回传（Phase 4，共识 D10）
 * - uploadDuanjuImageFile：外部/本地生图回流归档（豆包/即梦/本地 ComfyUI 产物）
 */
import { apiFetch } from '../client';
import type { BuiltFromHint, DuanjuProject, StoredImage } from '@shared/duanju';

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
