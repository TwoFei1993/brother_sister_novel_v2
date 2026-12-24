/**
 * 通用工作流执行层（从 ../comfy.ts 拆出）：与具体工作流类型（生图 / 视频 / 超分）无关的公共部分——
 * 占位符注入解析、参考文件上传、POST /prompt 提交、/history + /queue 轮询、/view 下载产物。
 */

/** 网络层人话报错：引擎离线/地址错误时给可执行的指引（原始 Failed to fetch 对用户无意义） */
function netErr(err: unknown): Error {
  if (err instanceof Error && err.name === 'TimeoutError') return new Error('本地引擎响应超时——请稍重试或确认引擎负载');
  return new Error('无法连接本地引擎——请确认已启动（scripts/comfy-start.sh）且设置页地址正确');
}

export interface VideoGenProgress {
  phase: 'uploading' | 'queued' | 'generating' | 'downloading' | 'done';
  elapsedSec: number;
}

/** 上传图片 → ComfyUI input 目录，返回可注入 LoadImage 的文件名（subfolder/name）。
 *  文件名统一加随机后缀（P1 修复）：固定名 + overwrite=true 在并发任务（批量分帧/双镜头生视频）下
 *  会互相覆盖——A 提交 workflow 时 LoadImage 读到的是 B 刚覆盖的参考图。 */
export async function uploadImage(url: string, blob: Blob, name: string, type = 'image/png'): Promise<string> {
  const dot = name.lastIndexOf('.');
  const unique = dot > 0
    ? `${name.slice(0, dot)}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${name.slice(dot)}`
    : `${name}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const form = new FormData();
  form.append('image', new File([blob], unique, { type }));
  form.append('overwrite', 'true');
  let r: Response;
  try {
    r = await fetch(`${url.replace(/\/$/, '')}/upload/image`, { method: 'POST', body: form });
  } catch (err) {
    throw netErr(err);
  }
  if (!r.ok) throw new Error(`图片上传失败（HTTP ${r.status}）`);
  const j = (await r.json()) as { name?: string; subfolder?: string };
  if (!j.name) throw new Error('图片上传返回异常');
  return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
}

/** 占位符全文替换后解析 workflow：值统一 JSON 转义（提示词含换行/引号/控制字符均安全）；非法 JSON 带原始原因人话报错 */
export function injectWorkflow(workflowText: string, placeholders: Record<string, string>): Record<string, unknown> {
  let text = workflowText;
  for (const [key, value] of Object.entries(placeholders)) {
    text = text.split(key).join(JSON.stringify(value).slice(1, -1));
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    throw new Error(`工作流 JSON 不合法（${detail}）——自定义模板请到设置页检查占位符结构`);
  }
}

/** 从 /history outputs 任意节点提取文件条目（SaveImage/SaveVideo/VHS_VideoCombine 通吃） */
function extractOutputFile(entry: { outputs?: Record<string, Record<string, unknown[]>> }): {
  filename: string;
  subfolder: string;
  type: string;
} {
  for (const nodeOut of Object.values(entry.outputs ?? {})) {
    for (const arr of Object.values(nodeOut ?? {})) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (item && typeof item === 'object' && typeof (item as { filename?: unknown }).filename === 'string') {
          const o = item as { filename: string; subfolder?: unknown; type?: unknown };
          return {
            filename: o.filename,
            subfolder: typeof o.subfolder === 'string' ? o.subfolder : '',
            type: typeof o.type === 'string' ? o.type : 'output',
          };
        }
      }
    }
  }
  throw new Error('生成完成但未找到输出文件');
}

/**
 * 提交 workflow（阶段一）：注入 → 数值覆盖 → POST /prompt → promptId。
 * 与轮询拆分的原因：手机长任务跨页面生命周期——prompt_id 持久化后可恢复轮询。
 */
export async function submitWorkflow(
  base: string,
  workflowText: string,
  placeholders: Record<string, string>,
  valuePatch?: (wf: Record<string, unknown>) => void,
): Promise<string> {
  const workflow = injectWorkflow(workflowText, placeholders);
  valuePatch?.(workflow);
  const clientId = `app-${Math.random().toString(36).slice(2, 10)}`;
  let submit: Response;
  try {
    submit = await fetch(`${base}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    });
  } catch (err) {
    throw netErr(err);
  }
  if (!submit.ok) {
    const t = await submit.text().catch(() => '');
    throw new Error(`任务提交失败（HTTP ${submit.status}）：${t.slice(0, 160)}`);
  }
  const { prompt_id: promptId } = (await submit.json()) as { prompt_id: string };
  if (!promptId) throw new Error('任务提交返回异常（无 prompt_id）');
  return promptId;
}

/** 轮询 workflow（阶段二）：至完成并下载产物 blob；deadlineMs 从调用时点起算 */
export async function pollWorkflow(
  base: string,
  promptId: string,
  deadlineMs: number,
  onTick?: () => void,
): Promise<Blob> {
  const deadline = Date.now() + deadlineMs;
  // P2 修复：history 连续缺失计数——ComfyUI 重启丢队列/history 被清时提前报「任务丢失」而非傻等 20 分钟
  let missingStreak = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    onTick?.();
    let entry: { status?: { completed?: boolean; status_str?: string }; outputs?: Record<string, Record<string, unknown[]>> };
    let inHistory = false;
    try {
      const r = await fetch(`${base}/history/${promptId}`, { signal: AbortSignal.timeout(10_000) });
      const j = (await r.json()) as Record<string, typeof entry>;
      entry = j?.[promptId];
      inHistory = entry !== undefined;
      if (!inHistory) entry = {};
    } catch {
      continue; // 单次轮询抖动静默重试
    }
    if (!inHistory) {
      // ComfyUI 只把「已完成」的任务写 history——执行中查 /history 恒为空。
      // H3-Image 一张 3-8 分钟，远超旧 60s 阈值：先查 /queue 确认还在执行就不算丢失
      //（P2 原语义保留：queue 也没有且连续 20 次缺失才报「任务从引擎队列消失」）。
      let inQueue = false;
      try {
        const q = await fetch(`${base}/queue`, { signal: AbortSignal.timeout(10_000) });
        const qj = (await q.json()) as { queue_running?: unknown[][]; queue_pending?: unknown[][] };
        inQueue = [...(qj.queue_running ?? []), ...(qj.queue_pending ?? [])].some((it) => it[1] === promptId);
      } catch {
        continue; // 抖动静默重试
      }
      if (inQueue) {
        missingStreak = 0;
        continue;
      }
      missingStreak += 1;
      if (missingStreak >= 20) {
        throw new Error('任务从引擎队列消失（可能引擎重启或 history 被清）——请重新生成');
      }
      continue;
    }
    missingStreak = 0;
    if (entry.status?.status_str === 'error') throw new Error('ComfyUI 生成失败（详见 ComfyUI 界面日志）');
    if (entry.status?.completed || entry.status?.status_str === 'success') {
      const { filename, subfolder, type } = extractOutputFile(entry);
      const q = new URLSearchParams({ filename, subfolder, type });
      const vr = await fetch(`${base}/view?${q.toString()}`);
      if (!vr.ok) throw new Error(`产物下载失败（HTTP ${vr.status}）`);
      return await vr.blob();
    }
  }
  throw Object.assign(new Error('超时未完成——可在 ComfyUI 界面查看任务状态'), { code: 'POLL_TIMEOUT' }); // 带标记：调用方据此区分「等太久」与「任务丢了」
}

/**
 * 通用执行：注入 → 提交 → 轮询 → 下载产物 blob。
 * deadlineMs 兜底：生图 5 分钟 / 视频 20 分钟；轮询抖动静默重试。
 * valuePatch：占位符替换解析后、提交前的数值级覆盖（如画质预设改 width/height/steps）。
 */
export async function runWorkflow(
  base: string,
  workflowText: string,
  placeholders: Record<string, string>,
  deadlineMs: number,
  onTick?: () => void,
  valuePatch?: (wf: Record<string, unknown>) => void,
): Promise<Blob> {
  const promptId = await submitWorkflow(base, workflowText, placeholders, valuePatch);
  return pollWorkflow(base, promptId, deadlineMs, onTick);
}
