/**
 * 变量的读取与回写（自 finalize.ts 拆出，控制单文件 ≤300 行；finalize.ts 原地重导出，导出面不变）：
 * - readGlobalsSnapshot：任务开头读一次全局变量快照（buildMacroEnv 的 global getVar 数据源）
 * - persistVariablesServer：章节收尾把 {{setvar}} 的产出写回 work.json / config.json
 */
import { join } from 'node:path';
import type { Work } from '@shared/work';

import { withWorkLock } from '../../middleware/writer';
import { readJson, writeJsonAtomic } from '../../storage/store';
import { dataDir } from '../../routes/core/paths';
import { workFile } from '../../routes/works/works';
import type { PendingVars } from './assemble';

/** data/config.json（GET /api/config 的 server 数据源，routes/core/config.ts 同一布局） */
function configFile(): string {
  return join(dataDir(), 'config.json');
}

/** config.json 的写锁 key：与 PUT /api/config（routes/core/config.ts）同一字面量——
 *  读-合并-写必须串行，否则生成通道的全局变量回写与作者的设置保存互相覆盖 */
const CONFIG_LOCK = 'config';

/** 全局变量快照（Task 3.1 挂账：buildMacroEnv 的 global getVar 需调用方先读一次传入）。
 *  orchestrate 开头读一次传入整个任务生命周期；文件缺失/损坏按空表（server 无内存 store）。 */
export async function readGlobalsSnapshot(): Promise<Record<string, unknown>> {
  const config = await readJson<Record<string, unknown>>(configFile()).catch(() => null);
  return (config?.globalVariables as Record<string, unknown> | undefined) ?? {};
}

/**
 * 变量回写（引擎外持久化，best-effort）：work 级锁内读-合并-直写 settings.variables；
 * global 级进 config 锁内重读合并写（与 PUT /api/config 同一把锁，避免互相覆盖）。
 * 任何失败告警不抛（不影响正文入库——与 client 版 console.warn 语义一致）。
 */
export async function persistVariablesServer(work: Work, pending: PendingVars): Promise<void> {
  if (pending.work.size === 0 && pending.global.size === 0) return;
  try {
    if (pending.work.size > 0) {
      await withWorkLock(work.id, async () => {
        const current = await readJson<Work>(workFile(work.id));
        if (!current) return;
        const variables = { ...(current.settings.variables ?? {}), ...Object.fromEntries(pending.work) };
        await writeJsonAtomic(workFile(work.id), { ...current, settings: { ...current.settings, variables } });
      });
    }
    if (pending.global.size > 0) {
      await withWorkLock(CONFIG_LOCK, async () => {
        // 锁内重读：锁外的快照可能已被前一个写方（另一本书的回写 / 作者的 PUT）更新
        const config = (await readJson<Record<string, unknown>>(configFile()).catch(() => null)) ?? {};
        const globals = (config.globalVariables as Record<string, string> | undefined) ?? {};
        const merged = { ...config, globalVariables: { ...globals, ...Object.fromEntries(pending.global) } };
        await writeJsonAtomic(configFile(), merged);
      });
    }
  } catch (err) {
    console.warn('[novel-gen] 变量持久化失败（不影响正文入库）', err);
  }
}
