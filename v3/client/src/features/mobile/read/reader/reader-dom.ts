/**
 * 阅读器点击 / 划线命中的 DOM 判定（自 ../Reader.tsx 拆出）：点击点是否落在文字上、离点击最近的段落、
 * 选区锚点所在段落、点击落在左右 1/3 边缘区的翻章方向。
 * 纯 DOM 只读函数，不含 React 状态；点击与划线行为的编排在 Reader。
 */

/** 点击点是否落在文字上（caret 命中文本节点）；段落间空白/页边返回 false */
export function hitText(x: number, y: number): boolean {
  const d = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null;
  };
  if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    return !!r && r.startContainer.nodeType === Node.TEXT_NODE;
  }
  const pos = d.caretPositionFromPoint?.(x, y);
  return !!pos && pos.offsetNode.nodeType === Node.TEXT_NODE;
}

/** 离点击纵坐标最近的段落下标（[data-para-index]）；一个段落都没有返回 -1 */
export function nearestParaIndex(article: HTMLElement, y: number): number {
  const paras = Array.from(article.querySelectorAll<HTMLElement>('[data-para-index]'));
  let best = -1;
  let bestDist = Infinity;
  for (const el of paras) {
    const r = el.getBoundingClientRect();
    const d = Math.abs(y - (r.top + r.height / 2));
    if (d < bestDist) {
      bestDist = d;
      best = Number(el.dataset.paraIndex);
    }
  }
  return best;
}

/** 选区锚点所在的段落元素（[data-para-index]，取文档顺序第一个）；不在任何段落内返回 null */
export function anchorParaElement(anchor: Node | null): HTMLElement | null {
  const paras = document.querySelectorAll<HTMLElement>('[data-para-index]');
  for (const el of paras) {
    if (el.contains(anchor)) return el;
  }
  return null;
}

/** 点击落在容器左右 1/3 边缘区时的翻章方向：左=-1、右=+1、中间=0（不翻章） */
export function tapEdgeZone(rect: DOMRect, clientX: number): -1 | 0 | 1 {
  const x = clientX - rect.left;
  if (x < rect.width / 3) return -1;
  if (x > (rect.width * 2) / 3) return 1;
  return 0;
}
