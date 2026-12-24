/**
 * 资产附属文件布局与写锁 key（library 资产通用）。
 * 纯路径函数、不依赖 crud.ts，避免与 crudRouter 互相 import。
 */
import { rm } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { logger } from '../../middleware/logger';

/**
 * 资产级写锁 key：`asset:<相对 DATA_DIR 的目录>:<id>`。
 * 同一资产的 PATCH / DELETE / 空卡自愈共用一把锁（互相串行），不同资产并行。
 */
export function assetLockKey(dataRoot: string, dir: string, id: string): string {
  return `asset:${relative(dataRoot, dir).split(sep).join('/')}:${id}`;
}

/**
 * 某项资产除 <id>.json 之外的附属文件：
 * - characters（角色卡）：<id>.png 头像底图（io-card 导入 PNG 时落盘）；
 * - duanju-assets/<type>（短剧资产）：duanju-assets/files/<type>/<id>/ 整个图片目录。
 * 其余资产只有 JSON，返回空数组。id 必须已过白名单校验。
 */
export function companionPaths(dataRoot: string, dir: string, id: string): string[] {
  const rel = relative(dataRoot, dir).split(sep).join('/');
  if (rel === 'characters') return [join(dir, `${id}.png`)];
  const duanju = /^duanju-assets\/([^/]+)$/.exec(rel);
  if (duanju) return [join(dataRoot, 'duanju-assets', 'files', duanju[1]!, id)];
  return [];
}

/** 删除附属文件/目录；不存在视为已删，其余失败只告警（JSON 已删，不让 500 掩盖半完成状态） */
export async function removeCompanions(paths: string[]): Promise<void> {
  for (const path of paths) {
    await rm(path, { recursive: true, force: true }).catch((err: unknown) => {
      logger.warn({ err, path }, '资产附属文件清理失败');
    });
  }
}
