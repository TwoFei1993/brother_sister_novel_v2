/**
 * LLM 密钥（设计 §6 / §4.1）：PUT /api/secrets 明文落盘，GET 只回布尔掩码
 *
 * secrets.json 仅服务端可读（LLM 代理调用时需要原文）；
 * 对外任何接口都不回传明文，掩码 {openai: bool, ...} 只表示"该通道是否已配置"。
 * PUT /secrets/zhipu：智谱文本与生图通道共享密钥。
 */
import { join } from 'node:path';
import { Router } from 'express';
import { z } from 'zod';

import { zodBody } from '../../middleware/validate';
import { readJson, writeJsonAtomic } from '../../storage/store';

import { dataDir } from './paths';

/** 三通道密钥 schema：apiKey 必填非空；三通道均可选自定义 baseUrl（兼容中转站，如 MiniMax 的 Claude 兼容端点） */
export const secretsSchema = z.object({
  openai: z
    .object({
      apiKey: z.string().min(1, 'apiKey 不能为空'),
      baseUrl: z.string().url('必须是合法 URL').optional(),
    })
    .optional(),
  gemini: z
    .object({
      apiKey: z.string().min(1, 'apiKey 不能为空'),
      baseUrl: z.string().url('必须是合法 URL').optional(),
    })
    .optional(),
  claude: z
    .object({
      apiKey: z.string().min(1, 'apiKey 不能为空'),
      baseUrl: z.string().url('必须是合法 URL').optional(),
    })
    .optional(),
  /** 智谱文本与 GLM-Image 的共用密钥 */
  zhipu: z
    .object({
      apiKey: z.string().min(1, 'apiKey 不能为空'),
    })
    .optional(),
  /** 生图通道（Seedream 5.0 flash，火山方舟 ark） */
  ark: z
    .object({
      apiKey: z.string().min(1, 'apiKey 不能为空'),
    })
    .optional(),
});

export type Secrets = z.infer<typeof secretsSchema>;

/** 掩码形态：通道是否已配置密钥（health 与 GET 共用同一判定） */
export type SecretsMask = { openai: boolean; gemini: boolean; claude: boolean; zhipu: boolean; ark: boolean };

function secretsFile(): string {
  return join(dataDir(), 'secrets.json');
}

/** 读取密钥掩码：文件不存在或通道缺 apiKey 都算未配置（不抛错，掩码是查询语义） */
export async function readSecretsMask(): Promise<SecretsMask> {
  const secrets = await readJson<Secrets>(secretsFile());
  return {
    openai: Boolean(secrets?.openai?.apiKey),
    gemini: Boolean(secrets?.gemini?.apiKey),
    claude: Boolean(secrets?.claude?.apiKey),
    zhipu: Boolean(secrets?.zhipu?.apiKey),
    ark: Boolean(secrets?.ark?.apiKey),
  };
}

export const secretsRouter = Router();

// GET/PUT 与下面的 PATCH/单通道 PUT 同风格：async handler 自己 try/catch → next(err)（Express 4 不捕获）

secretsRouter.get('/', async (_req, res, next) => {
  try {
    res.json(await readSecretsMask());
  } catch (error) {
    next(error);
  }
});

secretsRouter.put('/', zodBody(secretsSchema), async (req, res, next) => {
  try {
    await saveSecrets(req.body as Secrets, true);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/** 所有通道共享一份文件，串行合并，避免两个面板同时保存时丢失更新。 */
let writes = Promise.resolve();
function saveSecrets(changes: Secrets, replace = false): Promise<void> {
  const file = secretsFile();
  const pending = writes.then(async () => {
    const previous = await readJson<Secrets>(file);
    const next = { ...(replace ? {} : previous), ...changes };
    // 备用密钥由服务端私有配置管理。重存同一主通道时保留，切换账户时清除。
    const old = previous?.claude as (Secrets['claude'] & {fallbackApiKey?:string}) | undefined;
    if(old?.fallbackApiKey && next.claude?.apiKey===old.apiKey && next.claude.baseUrl===old.baseUrl){
      Object.assign(next.claude,{fallbackApiKey:old.fallbackApiKey});
    }
    await writeJsonAtomic(file, next);
  });
  writes = pending.catch(() => undefined);
  return pending;
}

secretsRouter.patch('/', zodBody(secretsSchema.strict()), async (req, res, next) => {
  try {
    await saveSecrets(req.body as Secrets);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

for (const channel of ['zhipu', 'ark'] as const) {
  secretsRouter.put(`/${channel}`, zodBody(secretsSchema.shape[channel].unwrap()), async (req, res, next) => {
    try {
      await saveSecrets({ [channel]: req.body as { apiKey: string } });
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
}
