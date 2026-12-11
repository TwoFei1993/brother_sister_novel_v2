/**
 * 定妆四格裁切（2026-12-11 v4）：从田字 2×2 设定图原图裁出四张单图。
 *
 * 版式与 characterQuadSheetPrompt 对应：上排左=正面特写、上排右=侧面特写、
 * 下排左=正面全身、下排右=背面全身。四格等大，直接对半切。
 * 归档 prompt 前缀：【正面特写】/【侧面特写】/【正面全身】/【背面全身】
 * （frameBodyRefImage 按「背面全身」前缀+朝向选图；锚点特写走主参考 refImageId）。
 */

async function blobToBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob);
  } catch {
    throw new Error('设定图裁切失败：生成图片无法解码');
  }
}

export interface QuadSheetCrops {
  /** 上排左：正脸胸像特写（主参考/锚点） */
  frontCloseup: Blob;
  /** 上排右：四分之三侧脸胸像特写 */
  sideCloseup: Blob;
  /** 下排左：正面全身 */
  frontFull: Blob;
  /** 下排右：背面全身 */
  backFull: Blob;
}

/** 田字四格裁切：按提示词格位对半切横竖，得到四张单图。 */
export async function cropQuadSheetSlots(sheet: Blob): Promise<QuadSheetCrops> {
  const img = await blobToBitmap(sheet);
  const w = Math.round(img.width / 2);
  const h = Math.round(img.height / 2);
  const cut = async (sx: number, sy: number): Promise<Blob> => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('设定图裁切失败：canvas 不可用');
    ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h);
    return new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('设定图裁切失败'))), 'image/png'),
    );
  };
  return {
    frontCloseup: await cut(0, 0),
    sideCloseup: await cut(w, 0),
    frontFull: await cut(0, h),
    backFull: await cut(w, h),
  };
}
