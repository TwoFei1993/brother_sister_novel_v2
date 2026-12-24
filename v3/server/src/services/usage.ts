import { open, stat, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from '../routes/core/paths';
import { logger } from '../middleware/logger';
import { withWorkLock } from '../middleware/writer';
import { unitLabels, type Usage } from '@shared/hooks/usage';

const file = () => join(dataDir(), 'studio-usage.jsonl');
/** 每次成功调用仅追加计量，不记录提示词、正文或凭据。计量失败不重试收费操作。 */
export async function recordUsage(...rows: Usage[]) {
  try {
    const time = Date.now();
    await appendFile(file(), JSON.stringify({time, rows}) + '\n', 'utf8');
  } catch (err) { logger.warn({err}, '用量记录失败'); }
}

/** 从 start 读到 end（字节偏移）；文件在读的过程中被截短时返回实际读到的部分 */
export async function readRangeBytes(path: string, start: number, end: number): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(Math.max(0, end - start));
    let read = 0;
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, start + read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    return read === buffer.length ? buffer : buffer.subarray(0, read);
  } finally {
    await handle.close();
  }
}

/** 增量读缓存（按文件路径）：studio-usage.jsonl 只增不减，全量读会随调用量线性变慢。
 *  记文件身份（设备号:inode）与已消费的字节数；文件被截短 / 换了文件就从头读。 */
interface UsageCache {
  identity: string;
  offset: number;
  sums: Map<string, Usage>;
}
const caches = new Map<string, UsageCache>();

function addLine(sums: Map<string, Usage>, line: string): void {
  try {
    const entry: { rows: Usage[] } = JSON.parse(line);
    for (const { unit, model, quantity } of entry.rows) {
      if (!Object.hasOwn(unitLabels, unit) || typeof model !== 'string' || !Number.isFinite(quantity) || quantity < 0) continue;
      const key = unit + ':' + model;
      sums.set(key, {unit, model, quantity: (sums.get(key)?.quantity ?? 0) + quantity});
    }
  } catch { logger.warn('跳过损坏的用量记录'); }
}

/** 用量汇总：只读上次之后新增的字节；末尾没写完的半行留到下次补齐再算。
 *  同一文件串行：多个请求同时到达（多标签页、刷新时在途请求未取消）时，原先都从上次的偏移读、
 *  往同一份累计里加，后到的请求把用量算了两遍。 */
export function usageSummary(): Promise<Usage[]> {
  const path = file();
  return withWorkLock(`usage:${path}`, () => summarize(path));
}

async function summarize(path: string): Promise<Usage[]> {
  const info = await stat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (!info) {
    caches.delete(path);
    return [];
  }
  const identity = `${info.dev}:${info.ino}`;
  let cache = caches.get(path);
  if (!cache || cache.identity !== identity || info.size < cache.offset) {
    cache = { identity: identity, offset: 0, sums: new Map() };
  }
  caches.set(path, cache);
  if (info.size <= cache.offset) return [...cache.sums.values()];
  const chunk = (await readRangeBytes(path, cache.offset, info.size)).toString('utf8');
  // 只消费以换行结尾的整行；末尾半行不推进偏移，下次从它开头重读
  const complete = chunk.endsWith('\n') ? chunk : chunk.slice(0, chunk.lastIndexOf('\n') + 1);
  for (const line of complete.split('\n')) if (line) addLine(cache.sums, line);
  cache.offset += Buffer.byteLength(complete, 'utf8');
  return [...cache.sums.values()];
}
