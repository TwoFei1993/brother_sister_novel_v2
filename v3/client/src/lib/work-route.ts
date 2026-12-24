/**
 * 作品页路径（建书后跳转用）：移动设备走手机外壳 /m/work/:id，桌面走 /work/:id。
 *
 * 判定与 App 的 MobileRedirect 守卫同源（lib/device.ts）——建完书直接跳对入口，不经守卫
 * 二次重定向、不闪一帧桌面布局。此前向导（PlannerPage）与章节大纲导入建完书固定跳 /work/:id，
 * 手机用户从「我的」「手机书架」进来建书后脱离了手机外壳（没底栏、没键盘适配）。
 */
import { isMobileDevice } from './device';

export function workPath(workId: string): string {
  return `${isMobileDevice() ? '/m' : ''}/work/${workId}`;
}
