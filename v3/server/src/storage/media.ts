import { randomUUID } from 'node:crypto';
import { mkdir, rename, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { logger } from '../middleware/logger';
import { HttpError } from '../middleware/validate';

// 给项目索引、正文和日志保留 256 MiB。上传使用实际字节数，云端生成前预留一张图的空间。
const MiB = 1024 * 1024;
const RESERVE = 256 * MiB;
export const SPACE_ERROR = '服务器磁盘空间不足，请释放空间后重试。保存媒体后需保留至少 256 MiB 可用空间。';

export function isDiskFull(err: unknown): boolean {
  return err instanceof Error && 'code' in err && (err.code === 'ENOSPC' || err.code === 'EDQUOT');
}

export async function checkMediaSpace(dir: string, bytes = 16 * MiB): Promise<void> {
  // 首次生成时图片目录可能还不存在，预检不创建目录。
  const info = await statfs(dir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' && dirname(dir) !== dir) return null;
    throw err;
  });
  if (!info) return checkMediaSpace(dirname(dir), bytes);
  const { bavail, bsize } = info;
  if (bavail * bsize < bytes + RESERVE) throw new HttpError(507, SPACE_ERROR);
}

/** 同目录改名发布，保留后缀供 ffmpeg 推断格式。临时名不会通过媒体下载白名单。 */
export async function publishMedia(
  file: string,
  produce: (temp: string) => Promise<void>,
  bytes?: number,
): Promise<void> {
  const dir = dirname(file);
  await checkMediaSpace(dir, bytes);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.upload-${randomUUID()}${extname(file)}`);
  try {
    await produce(temp);
    const { size } = await stat(temp);
    if (!size || (bytes !== undefined && size !== bytes)) throw new HttpError(500, '媒体文件不完整，请重新保存');
    if (bytes === undefined) await checkMediaSpace(dir, 0);
    await rename(temp, file);
  } catch (err) {
    await unlink(temp).catch((cleanup: NodeJS.ErrnoException) => {
      if (cleanup.code !== 'ENOENT') logger.warn({ err: cleanup }, '媒体临时文件清理失败');
    });
    throw err;
  }
}

export function writeMedia(file: string, data: Buffer): Promise<void> {
  return publishMedia(file, (temp) => writeFile(temp, data, { flag: 'wx' }), data.length);
}
