/**
 * project 内相对路径的安全解析。
 *
 * StoredImage.path / finalVideo.path 等 field 是客户端可写（PATCH）的自由字符串，
 * 直接 join(worksDir(), id, path) 会被 `../../secrets.json` 带到作品目录之外。
 * 这里统一：resolve 后必须仍落在该作品的 duanju/ 目录内，且扩展名在白名单内，否则 400。
 * 文件名字符集不限制（老作品有手工放入的中文文件名），穿越防护只靠目录包含 + 扩展名白名单。
 */
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';

import { HttpError } from '../../../middleware/validate';
import { worksDir } from '../../works/works';

/** 允许读取的媒体扩展名（图片 + 视频）；与 GET /files/:name 的文件名白名单同源 */
export const MEDIA_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm'] as const;

/** 媒体文件名白名单：[\w-]+\.(<白名单扩展名>)。qc 取文件名、/files/:name 路由共用 */
export const MEDIA_FILE_RE = new RegExp(`^[\\w-]+\\.(${MEDIA_EXTENSIONS.join('|')})$`);

const EXT_RE = new RegExp(`\\.(${MEDIA_EXTENSIONS.join('|')})$`, 'i');

/** 作品 duanju/ 目录绝对路径（project 内 path 的解析基准） */
export function duanjuDir(workId: string): string {
  return resolve(worksDir(), workId, 'duanju');
}

/** 解析 project 内的相对媒体路径为绝对路径；越界 / 绝对路径 / 非白名单扩展名 → 400 */
export function duanjuMediaPath(workId: string, rel: string): string {
  const base = duanjuDir(workId);
  const full = resolve(base, rel);
  const inside = relative(base, full);
  // relative() 给出 .. 或 ..\ 前缀 = 落在基准目录之外；绝对路径同理；空串 = 指向目录本身
  const escaped = inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside);
  if (escaped || !EXT_RE.test(basename(full))) {
    throw new HttpError(400, '非法的媒体路径');
  }
  return full;
}
