/** 伏笔连线：第 from 章埋下 cause，到第 due 章兑现出 effect。 */
export interface FlowLink {
  readonly from: number
  readonly cause: string
  readonly due: number
  readonly effect: string
}

/** 判断是否为可追踪的前向连线：起点必须早于兑现章，且不是自环。 */
function isForward(link: FlowLink): boolean {
  return link.from < link.due
}

/** 节点键：章号 + 短语。同一章里不同短语是不同节点，各自成链。 */
function nodeKey(chapter: number, phrase: string): string {
  return JSON.stringify([chapter, phrase])
}

/**
 * 找出第 n 章全部相关的上游章号（不含 n 本身），用于缩小写作提示词的扫描范围。
 *
 * 规则：
 * - 起点是所有「兑现章 === n」的前向连线，它们的埋设章直接算上游；
 * - 再往前走，必须「章号与短语同时匹配」：上游连线的兑现章等于当前埋设章，
 *   且上游连线的 effect 等于当前连线的 cause；
 * - 只走前向连线（from < due），倒序、自环连线一律忽略；
 * - 去重按「章号 + 短语」节点进行：同一章的不同短语是两条独立的链，互不遮挡；
 * - 结果与连线顺序、重复、分支汇聚无关。
 */
export function ancestors(links: readonly FlowLink[], n: number): Set<number> {
  const result = new Set<number>()
  /** 已展开的节点（章号 + 短语） */
  const expanded = new Set<string>()
  /** 待展开的节点：在 chapter 章埋下了 phrase */
  const frontier: Array<{ chapter: number; phrase: string }> = []

  for (const link of links) {
    if (link.due === n && isForward(link)) frontier.push({ chapter: link.from, phrase: link.cause })
  }

  while (frontier.length > 0) {
    const node = frontier.pop()!
    const key = nodeKey(node.chapter, node.phrase)
    if (expanded.has(key)) continue
    expanded.add(key)
    result.add(node.chapter)
    for (const link of links) {
      if (link.due === node.chapter && link.effect === node.phrase && isForward(link)) {
        frontier.push({ chapter: link.from, phrase: link.cause })
      }
    }
  }

  result.delete(n)
  return result
}
