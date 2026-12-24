/**
 * 内存防线（从 ../comfy.ts 拆出）：重任务提交前查 ComfyUI 视角空闲 RAM/VRAM，
 * 低于阈值先释放模型缓存再复核（防模型缓存累积撑爆 32G RAM / 12G VRAM）。
 */

interface ComfyHeadroom {
  ramFree: number;
  vramFree: number;
}

/** 查 ComfyUI 视角空闲资源（GB）；探不到返回 null（老版本/离线不拦截） */
async function comfyHeadroom(base: string): Promise<ComfyHeadroom | null> {
  try {
    const r = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const j = (await r.json()) as { devices?: Array<{ ram_free?: number; vram_free?: number }> };
    const d = j.devices?.[0];
    return d ? { ramFree: (d.ram_free ?? 0) / 1e9, vramFree: (d.vram_free ?? 0) / 1e9 } : null;
  } catch {
    return null;
  }
}

/** 释放 ComfyUI 已缓存的模型权重（RAM + VRAM）——POST /free */
async function freeComfyModels(base: string): Promise<boolean> {
  try {
    const r = await fetch(`${base}/free`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      signal: AbortSignal.timeout(10000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * 重任务提交前的内存防线：空闲低于阈值 → 释放模型缓存再复核（返回是否满足）。
 * 背景：2511(20G)/H3(8.5G)/SeedVR2(3.7G) 权重用完驻留累积，32G RAM 叠加系统进程
 * 常态只剩 4-5G，三链连续跑会把页面文件顶爆（os error 1455 进程崩溃）——
 * 紧张时弃缓存换稳定（代价：下次生成重新加载模型，~30s-1min）。
 */
export async function ensureComfyHeadroom(
  base: string,
  need: { ramGb?: number; vramGb?: number },
): Promise<boolean> {
  const short = (h: ComfyHeadroom): boolean =>
    (need.ramGb !== undefined && h.ramFree < need.ramGb) ||
    (need.vramGb !== undefined && h.vramFree < need.vramGb);
  let h = await comfyHeadroom(base);
  if (!h || !short(h)) return true;
  await freeComfyModels(base);
  h = await comfyHeadroom(base);
  return !h || !short(h);
}
