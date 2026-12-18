/** 仅提交当前通道的密钥，服务端负责合并。 */
import { useCallback, useEffect, useState } from 'react';

import { ApiError } from '../../api/client';
import FieldHint from '../../components/FieldHint';
import { useSettingsStore, type LlmSource } from '../../stores/settings';

import { getSecretsMask, putSecrets, testLlm } from './api';
import { describeLlmCode, type SecretsMask } from './types';

/** 单通道元数据（卡片循环渲染） */
const CHANNELS: ReadonlyArray<{ source: LlmSource; label: string; desc: string }> = [
  {
    source: 'openai',
    label: 'OpenAI 兼容',
    desc: 'OpenAI 官方或任何兼容接口（中转站可自定义 Base URL）',
  },
  { source: 'gemini', label: 'Google Gemini', desc: 'Gemini 原生接口，密钥从 Google AI Studio 获取' },
  { source: 'zhipu', label: '智谱 GLM', desc: '智谱官方文本接口，与 GLM-Image 共用密钥，更新后两处同时生效。' },
  { source: 'claude', label: 'Anthropic Claude', desc: 'Claude 原生接口，密钥从 Anthropic Console 获取' },
];

type TestOutcome = { kind: 'ok' } | { kind: 'fail'; text: string; code?: string };

const EMPTY_INPUTS: Record<LlmSource, { apiKey: string; baseUrl: string }> = {
  openai: { apiKey: '', baseUrl: '' },
  gemini: { apiKey: '', baseUrl: '' },
  zhipu: { apiKey: '', baseUrl: '' },
  claude: { apiKey: '', baseUrl: '' },
};

/** 各通道接口地址占位提示（留空即用此官方默认；兼容端点可覆盖） */
const BASEURL_PLACEHOLDER: Record<LlmSource, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com',
  zhipu: '',
  claude: 'https://api.anthropic.com',
};

export default function SecretsPanel() {
  const prefs = useSettingsStore((state) => state.llmPrefs);
  const [mask, setMask] = useState<SecretsMask | null>(null);
  const [inputs, setInputs] = useState(EMPTY_INPUTS);
  const [saving, setSaving] = useState<Partial<Record<LlmSource, boolean>>>({});
  const [testing, setTesting] = useState<Partial<Record<LlmSource, boolean>>>({});
  const [testOutcome, setTestOutcome] = useState<Partial<Record<LlmSource, TestOutcome | null>>>({});
  const [saveError, setSaveError] = useState<Partial<Record<LlmSource, string>>>({});

  const refreshMask = useCallback(() => {
    getSecretsMask()
      .then(setMask)
      .catch(() => setMask(null));
  }, []);

  useEffect(() => {
    refreshMask();
    window.addEventListener('secrets-changed', refreshMask);
    return () => window.removeEventListener('secrets-changed', refreshMask);
  }, [refreshMask]);

  async function handleSave(source: LlmSource): Promise<void> {
    const cur = inputs[source];
    const apiKey = cur.apiKey.trim();
    if (!apiKey || saving[source]) return;
    // 接口地址前端预校验（服务端 zod .url() 校验失败会 400）
    if (cur.baseUrl.trim()) {
      try {
        new URL(cur.baseUrl.trim());
      } catch {
        setSaveError((p) => ({ ...p, [source]: '接口地址格式不正确，须为完整网址（含 https://）' }));
        return;
      }
    }
    setSaving((p) => ({ ...p, [source]: true }));
    setSaveError((p) => ({ ...p, [source]: null }));
    try {
      const baseUrl = cur.baseUrl.trim();
      await putSecrets({ [source]: { apiKey, ...(baseUrl && { baseUrl }) } });
      setTestOutcome((p) => ({ ...p, [source]: null }));
      // 明文不回显、不留驻输入框；掩码以服务端真相为准刷新
      setInputs((prev) => ({ ...prev, [source]: { apiKey: '', baseUrl: '' } }));
      window.dispatchEvent(new Event('secrets-changed'));
    } catch (err) {
      setSaveError((p) => ({
        ...p,
        [source]: err instanceof ApiError ? err.message : '保存失败，请稍后重试',
      }));
    } finally {
      setSaving((p) => ({ ...p, [source]: false }));
    }
  }

  async function handleTest(source: LlmSource): Promise<void> {
    if (testing[source]) return;
    setTesting((p) => ({ ...p, [source]: true }));
    setTestOutcome((p) => ({ ...p, [source]: null }));
    try {
      const r = await testLlm(source, prefs.source === source ? prefs.model.trim() || undefined : undefined);
      setTestOutcome((p) => ({
        ...p,
        [source]: r.ok ? { kind: 'ok' } : { kind: 'fail', text: describeLlmCode(r.code), code: r.code },
      }));
    } catch (err) {
      setTestOutcome((p) => ({
        ...p,
        [source]: {
          kind: 'fail',
          text: err instanceof ApiError ? err.message : '请求失败，请稍后重试',
        },
      }));
    } finally {
      setTesting((p) => ({ ...p, [source]: false }));
    }
  }

  return (
    <section aria-label="LLM 接入" className="flex flex-col gap-4">
      <p className="text-sm text-[hsl(var(--fg-muted))]">
        密钥仅保存在服务端（data/secrets.json），浏览器不存储明文。测试连接会请求已保存的通道，可能产生费用。
      </p>
      {mask === null && (
        <p role="status" className="text-sm text-[hsl(var(--danger))]">
          配置状态加载失败，请刷新重试。
        </p>
      )}
      {CHANNELS.map((ch) => {
        const configured = mask?.[ch.source] === true;
        const outcome = testOutcome[ch.source];
        return (
          <div
            key={ch.source}
            className="rounded-2xl border border-[hsl(var(--border-soft))] bg-[hsl(var(--surface))] p-5"
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold">{ch.label}</h3>
              {configured && (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs text-emerald-400">
                  已配置
                </span>
              )}
            </div>
            <p className="mb-4 text-xs text-[hsl(var(--fg-muted))]">{ch.desc}</p>

            <label className="mb-1 flex items-center gap-1 text-sm" htmlFor={`apikey-${ch.source}`}>
              API Key
              <FieldHint text="服务商颁发的密钥（如 sk-…），用于验证你的身份。仅保存在服务端 data/secrets.json，浏览器不存储明文。" />
            </label>
            <input
              id={`apikey-${ch.source}`}
              type="password"
              value={inputs[ch.source].apiKey}
              onChange={(e) =>
                setInputs((p) => ({ ...p, [ch.source]: { ...p[ch.source], apiKey: e.target.value } }))
              }
              placeholder={configured ? '已配置（输入新值可更新）' : '粘贴 API Key'}
              autoComplete="off"
              className="mb-3 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2.5 text-base outline-none placeholder:text-[hsl(var(--fg-muted))] focus:border-[hsl(var(--accent))]"
            />

            {ch.source !== 'zhipu' && <>
            <label className="mb-1 flex items-center gap-1 text-sm" htmlFor={`baseurl-${ch.source}`}>
              接口地址（选填，留空用官方默认）
              <FieldHint text="使用兼容端点/中转站时才需要填（如 MiniMax 的 Claude 兼容地址）。官方直连留空即可。" />
            </label>
            <input
              id={`baseurl-${ch.source}`}
              type="url"
              value={inputs[ch.source].baseUrl}
              onChange={(e) =>
                setInputs((p) => ({ ...p, [ch.source]: { ...p[ch.source], baseUrl: e.target.value } }))
              }
              placeholder={BASEURL_PLACEHOLDER[ch.source]}
              autoComplete="off"
              className="mb-3 w-full rounded-lg border border-[hsl(var(--border-soft))] bg-[hsl(var(--bg))] px-3 py-2.5 text-base outline-none placeholder:text-[hsl(var(--fg-muted))] focus:border-[hsl(var(--accent))]"
            />

            </>}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={!inputs[ch.source].apiKey.trim() || saving[ch.source] === true}
                onClick={() => void handleSave(ch.source)}
                className="min-h-[36px] rounded-lg bg-[hsl(var(--accent))] px-4 text-sm font-medium text-[hsl(var(--accent-fg))] transition-opacity disabled:opacity-40"
              >
                {saving[ch.source] ? '保存中…' : '保存'}
              </button>
              <button
                type="button"
                disabled={testing[ch.source] === true || Boolean(inputs[ch.source].apiKey.trim()) || saving[ch.source]}
                onClick={() => void handleTest(ch.source)}
                className="min-h-[36px] rounded-lg border border-[hsl(var(--border-soft))] px-4 text-sm transition-colors hover:border-[hsl(var(--accent))] disabled:opacity-40"
              >
                {testing[ch.source] ? '测试中…' : '测试连接'}
              </button>
            </div>

            {saveError[ch.source] && (
              <p role="alert" className="mt-3 text-sm text-[hsl(var(--danger))]">
                {saveError[ch.source]}
              </p>
            )}
            {outcome?.kind === 'ok' && (
              <p role="status" className="mt-3 text-sm text-emerald-400">
                连接成功，该通道可用。
              </p>
            )}
            {outcome?.kind === 'fail' && (
              <p role="alert" className="mt-3 text-sm text-[hsl(var(--danger))]">{outcome.text}</p>
            )}
          </div>
        );
      })}
    </section>
  );
}
