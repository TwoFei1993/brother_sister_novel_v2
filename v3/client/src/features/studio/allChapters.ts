import { useWorkStore } from '../../stores/work';

/** 同一本书在途的加载：并发的调用共用同一次（连点「上架」时第二次不会因为「没进展」误报失败） */
const inFlight = new Map<string, Promise<boolean>>();

/** 上架和改编须看见整本书，不能把默认尾页当作全文。 */
export function loadFullBook(workId: string): Promise<boolean> {
  const running = inFlight.get(workId);
  if (running) return running;
  const task = loadUntilComplete(workId).finally(() => {
    if (inFlight.get(workId) === task) inFlight.delete(workId);
  });
  inFlight.set(workId, task);
  return task;
}

async function loadUntilComplete(workId: string): Promise<boolean> {
  const state = useWorkStore.getState;
  while (state().work?.id === workId && state().hasMore) {
    const before = state().messages.length;
    await state().loadOlder();
    if (state().hasMore && state().messages.length === before) {
      alert('尚未加载完整目录，请稍后重试');
      return false;
    }
  }
  return state().work?.id === workId;
}
