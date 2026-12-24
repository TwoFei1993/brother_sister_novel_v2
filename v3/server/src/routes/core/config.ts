/**
 * 运行配置（设计 §6 / §3.3）：GET/PUT /api/config → data/config.json
 *
 * 内容为非敏感配置（TTS 地址、全局变量）；登录后前端从这里拉取 TTS 地址，
 * 实现前端零硬编码后端地址。
 * GET：文件不存在返回默认值；读者只回 ttsBaseUrl（globalVariables 是作者的创作模板变量，不给读者）。
 * PUT（仅作者，装配见 index.ts）：在 'config' 锁内读盘、按顶层键合并——请求体里出现的顶层键用
 * 请求体的，没出现的保留磁盘上的（整文件覆盖会抹掉 globalVariables）。services/novel-gen 的
 * 全局变量回写共用同一把锁、同一个 key。
 * 清空 TTS 地址要显式提交空串：合并语义下「键没出现」表示保留原值，所以 ttsBaseUrl 接受 ''，
 * 服务端收到后把该键删掉。
 */
import { join } from 'node:path';
import type { RequestHandler } from 'express';
import { z } from 'zod';

import { zodBody } from '../../middleware/validate';
import { withWorkLock } from '../../middleware/writer';
import { readJson, writeJsonAtomic } from '../../storage/store';

import { dataDir } from './paths';

/** 配置 schema：ttsBaseUrl 必须是合法 URL，或空串（表示清除）；globalVariables 键值自由（模板引擎消费） */
export const configSchema = z.object({
  ttsBaseUrl: z.union([z.string().url('必须是合法 URL'), z.literal('')]).optional(),
  globalVariables: z.record(z.unknown()).optional(),
});

export type AppConfig = z.infer<typeof configSchema>;

/** config.json 写锁 key：PUT /config 与 services/novel-gen 的全局变量回写必须共用同一个（字面量 'config'） */
export const CONFIG_LOCK_KEY = 'config';

/** GET 兜底默认值：每次新建，避免调用方持有共享引用后互相污染 */
function defaultConfig(): AppConfig {
  return { globalVariables: {} };
}

function configFile(): string {
  return join(dataDir(), 'config.json');
}

/** 读配置：文件不存在 → null；文件损坏抛错，由调用方决定兜底还是降级 */
export function readConfig(): Promise<AppConfig | null> {
  return readJson<AppConfig>(configFile());
}

/** GET /config：作者全量；读者只回 ttsBaseUrl */
export const getConfig: RequestHandler = async (req, res, next) => {
  try {
    const config = (await readConfig()) ?? defaultConfig();
    if (req.auth?.role === 'reader') {
      res.json(config.ttsBaseUrl === undefined ? {} : { ttsBaseUrl: config.ttsBaseUrl });
      return;
    }
    res.json(config);
  } catch (err) {
    next(err);
  }
};

/** PUT /config：锁内读-按顶层键合并-写 */
export const putConfig: RequestHandler = async (req, res, next) => {
  try {
    const body = req.body as AppConfig;
    await withWorkLock(CONFIG_LOCK_KEY, async () => {
      const current = (await readJson<AppConfig>(configFile())) ?? {};
      const merged: Record<string, unknown> = { ...current };
      // 只覆盖请求体里真正出现的顶层键（undefined = 未提交，保留磁盘上的）
      for (const key of Object.keys(configSchema.shape) as Array<keyof AppConfig>) {
        const value = body[key];
        if (value === undefined) continue;
        if (key === 'ttsBaseUrl' && value === '') {
          delete merged.ttsBaseUrl; // 空串 = 清除地址
          continue;
        }
        merged[key] = value;
      }
      await writeJsonAtomic(configFile(), merged as AppConfig);
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
};
