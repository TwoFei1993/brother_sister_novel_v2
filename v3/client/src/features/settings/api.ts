/**
 * 设置域 API 封装：secrets / config / health / llm-test
 * 全部走统一 apiFetch（cookie 鉴权、非 2xx 抛 ApiError）。
 */
import { apiFetch } from '../../api/client';
import type { LlmSource } from '../../stores/settings';

import type { AppConfigDto, HealthDto, LlmTestResult, SecretsMask, SecretsPutBody } from './types';

/** 读取密钥掩码（哪些通道已配置） */
export function getSecretsMask(): Promise<SecretsMask> {
  return apiFetch<SecretsMask>('/api/secrets');
}

/** 单独更新密钥，其他通道保留 */
export function putSecrets(body: SecretsPutBody): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/api/secrets', { method: 'PATCH', body: JSON.stringify(body) });
}

/** 读取运行配置 */
export function getConfig(): Promise<AppConfigDto> {
  return apiFetch<AppConfigDto>('/api/config');
}

/**
 * 写入运行配置（服务端按顶层键合并：没提交的键保留原值；清空 ttsBaseUrl 要显式传空串）。
 * 调用方仍应先 GET 一并带回，保证 globalVariables 等字段是最新的。
 */
export function putConfig(config: AppConfigDto): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/api/config', { method: 'PUT', body: JSON.stringify(config) });
}

/** LLM 通道探活（model 缺省时 server 用各通道兜底小模型） */
export function testLlm(source: LlmSource, model?: string): Promise<LlmTestResult> {
  return apiFetch<LlmTestResult>('/api/llm/test', {
    method: 'POST',
    body: JSON.stringify(model ? { source, model } : { source }),
  });
}

/** 健康自检（免鉴权；TtsPanel 用 tts 四态，fail 表示服务器配置文件损坏） */
export function getHealth(): Promise<HealthDto> {
  return apiFetch<HealthDto>('/api/health');
}

/** PUT /api/secrets/zhipu：更新智谱文本和 GLM-Image 共享密钥 */
export function putZhipuKey(apiKey: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/api/secrets/zhipu', {
    method: 'PUT',
    body: JSON.stringify({ apiKey }),
  });
}

/** PUT /api/secrets/ark：仅写生图通道（Seedream/火山方舟）密钥——server 读-合-写 */
export function putArkKey(apiKey: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/api/secrets/ark', {
    method: 'PUT',
    body: JSON.stringify({ apiKey }),
  });
}
