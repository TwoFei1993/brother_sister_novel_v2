/**
 * 生成结果持久化（自 client/src/hooks/generation-pipeline.ts 拆出）：
 * - persistMessage：幂等入库（§9.2），并把服务端 bump 的 revision 同步回 work store
 * - persistVariables：变量回写（引擎外持久化，best-effort）
 */
import type { Message } from '@shared/message';
import type { Work } from '@shared/work';

import { apiFetch } from '../../api/client';
import { useSettingsStore } from '../../stores/settings';
import { useWorkStore } from '../../stores/work';

import type { PendingVars } from './assemble';

/** 幂等入库（§9.2）：server 按 messageId 幂等 upsert（同 id 整行替换），重发安全、无 409 路径。
 *  入库会 bump 服务端 work.revision：随响应同步回 work store，避免本会话后续 PATCH（变量回写/视图偏好）乐观锁 409。 */
export async function persistMessage(workId: string, message: Message): Promise<void> {
  const res = await apiFetch<{ ok: boolean; revision?: number }>(`/api/works/${workId}/messages`, {
    method: 'POST',
    body: JSON.stringify(message),
  });
  const { work } = useWorkStore.getState();
  if (work && work.id === workId && typeof res.revision === 'number' && res.revision > work.revision) {
    useWorkStore.getState().setWork({ ...work, revision: res.revision });
  }
}

/** 变量回写（引擎外持久化，best-effort）：作品级 PATCH work（带 revision），全局级 GET+merge+PUT config */
export async function persistVariables(work: Work, pending: PendingVars): Promise<void> {
  if (pending.work.size === 0 && pending.global.size === 0) return;
  try {
    if (pending.work.size > 0) {
      const variables = { ...(work.settings.variables ?? {}), ...Object.fromEntries(pending.work) };
      await apiFetch(`/api/works/${work.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ revision: work.revision, settings: { ...work.settings, variables } }),
      });
    }
    if (pending.global.size > 0) {
      const config = await apiFetch<Record<string, unknown>>('/api/config');
      const globals = (config.globalVariables as Record<string, string> | undefined) ?? {};
      const merged = { ...config, globalVariables: { ...globals, ...Object.fromEntries(pending.global) } };
      await apiFetch('/api/config', { method: 'PUT', body: JSON.stringify(merged) });
      useSettingsStore.getState().setConfig(merged);
    }
  } catch (err) {
    console.warn('[useGenerate] 变量持久化失败（不影响正文入库）', err);
  }
}
