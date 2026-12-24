/**
 * 自检（设计 §3.3 / §6）：GET /api/health（免鉴权）
 *
 * 三项探针（仅作者登录态可见）：
 * - storage：data/ 可写探针（写探针文件后删除，任一步失败即 fail）
 * - tts：config.ttsBaseUrl 未设置 → unset；fetch 连通（3s 超时，任何响应都算通）→ ok；网络层失败 → down
 * - llm：各通道密钥是否已配置（掩码，与 GET /api/secrets 同一判定）
 *
 * 未登录与读者只拿到 storage 一项：TTS 探针会让服务器向配置的地址发请求，llm 掩码说明哪些通道配了密钥，
 * 这两项不该由任何人都 able 触发或读取。容器探活与自动更新脚本只看状态码，不受影响；
 * 设置页的「测试连通」是作者登录态。
 *
 * 免鉴权接口的兜底：config.json / secrets.json 损坏时对应探针降级为 'fail' 并记日志，
 * 绝不让异常冒泡成未处理 rejection（Express 4 不捕获 async 错误，会让请求挂死）。
 */
import type { Request, RequestHandler } from 'express';
import { join } from 'node:path';

import { authOf } from '../../middleware/auth';
import { logger } from '../../middleware/logger';
import { deleteFile, writeJsonAtomic } from '../../storage/store';

import { readConfig } from './config';
import { dataDir } from './paths';
import { readSecretsMask, type SecretsMask } from './secrets';

const PROBE_FILE = '.health-probe';
const TTS_TIMEOUT_MS = 3000;

export interface HealthResult {
  storage: 'ok' | 'fail';
  /** fail = config.json 无法解析 */
  tts: 'ok' | 'down' | 'unset' | 'fail';
  /** fail = secrets.json 无法解析 */
  llm: SecretsMask | 'fail';
}

/** data/ 可写探针：写入探针文件再删除；双步都成功才 ok，并保证不留垃圾文件 */
async function probeStorage(): Promise<'ok' | 'fail'> {
  try {
    await writeJsonAtomic(join(dataDir(), PROBE_FILE), { at: Date.now() });
    await deleteFile(join(dataDir(), PROBE_FILE));
    return 'ok';
  } catch {
    return 'fail';
  }
}

/** TTS 连通：3s 超时；拿到任何 HTTP 响应都算可达（状态码不代表服务内部健康） */
async function probeTts(): Promise<HealthResult['tts']> {
  let ttsBaseUrl: string | undefined;
  try {
    ttsBaseUrl = (await readConfig())?.ttsBaseUrl;
  } catch (err) {
    logger.error({ err }, '健康检查：config.json 无法解析，tts 探针降级为 fail');
    return 'fail';
  }
  if (!ttsBaseUrl) return 'unset';
  try {
    await fetch(ttsBaseUrl, { signal: AbortSignal.timeout(TTS_TIMEOUT_MS) });
    return 'ok';
  } catch {
    return 'down';
  }
}

async function probeLlm(): Promise<HealthResult['llm']> {
  try {
    return await readSecretsMask();
  } catch (err) {
    logger.error({ err }, '健康检查：secrets.json 无法解析，llm 探针降级为 fail');
    return 'fail';
  }
}

export const healthHandler: RequestHandler = async (req, res, next) => {
  try {
    // 先探存储：未登录与读者只拿这一项，不触发对外请求、不回密钥配置情况
    const storage = await probeStorage();
    if (authOf(req)?.role !== 'author') {
      res.json({ storage });
      return;
    }
    const [tts, llm] = await Promise.all([probeTts(), probeLlm()]);
    const result: HealthResult = { storage, tts, llm };
    res.json(result);
  } catch (err) {
    next(err);
  }
};
