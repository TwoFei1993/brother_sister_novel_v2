import { useWorkStore } from '../../stores/work';

/** 上架和改编须看见整本书，不能把默认尾页当作全文。 */
export async function loadFullBook(workId: string): Promise<boolean> {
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
