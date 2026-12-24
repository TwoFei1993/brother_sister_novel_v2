/**
 * 剧情图候选的原文证据核对：模型给出的候选必须逐字落在正文里才算数。
 * 只保留能在证据行中定位到唯一行号的候选，定位不到的一律丢弃。
 */
import { suggestionSchema, type EvidenceRow, type Suggestion, type Verified } from './schema'

const MAX_CANDIDATES = 32
const MAX_VERIFIED = 8

interface Anchored {
  line: number
}

/** 引文在正文里的定位结果；不满足「单行、同时见于 text 与 excerpt、在 text 中唯一」返回 null。 */
function anchor(row: EvidenceRow, quote: string): Anchored | null {
  if (!quote || quote.includes('\n') || quote.includes('\r')) return null
  if (!row.excerpt.includes(quote)) return null
  const index = row.text.indexOf(quote)
  if (index < 0 || row.text.indexOf(quote, index + 1) >= 0) return null
  return { line: row.text.slice(0, index).split('\n').length }
}

function hasAll(haystack: string, needles: readonly string[]): boolean {
  return needles.every((needle) => needle.trim() !== '' && haystack.includes(needle))
}

function verify(item:Suggestion, rows:readonly EvidenceRow[], at:Anchored):Verified|null {
  switch(item.kind){
    case 'alias':
      return hasAll(item.quote,[item.name,item.alias])?{...item,...at}:null
    case 'knowledge':
      return hasAll(item.quote,[item.name,item.fact])&&(!item.source||item.quote.includes(item.source))
        ?{...item,...at}:null
    case 'cause':{
      if(!item.quote.includes(item.cause)||!item.effectQuote.includes(item.effect))return null
      const result=rows.find(row=>row.chapter===item.due)
      const end=result&&anchor(result,item.effectQuote)
      return end?{...item,...at,effectLine:end.line}:null
    }
    case 'hint':return {...item,...at}
  }
}

/** 是否属于本轮新增：发生章要晚于 since；前因允许落在旧章，但结果章必须是新的。 */
function isNew(item: Suggestion, since: number): boolean {
  if (item.kind === 'cause') return item.due > since
  return item.chapter > since
}

function dedupKey(item: Suggestion): string {
  switch (item.kind) {
    case 'alias':
      return `alias|${item.chapter}|${item.name}|${item.alias}`
    case 'knowledge':
      return `knowledge|${item.chapter}|${item.name}|${item.fact}`
    case 'cause':
      return `cause|${item.chapter}|${item.cause}|${item.due}|${item.effect}`
    case 'hint':
      return `hint|${item.chapter}|${item.desc}`
  }
}

/**
 * 核对模型解析出的 graph 候选。
 * @param raw 模型输出里解析出的候选数组（未知结构，逐条校验）
 * @param rows 各章证据行（正文 text + 摘录 excerpt）
 * @param since 已入库的最大章号，只接收其后新增的候选
 */
export function verifySuggestions(raw: unknown, rows: readonly EvidenceRow[], since: number): Verified[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const verified: Verified[] = []
  for (const entry of raw.slice(0, MAX_CANDIDATES)) {
    if (verified.length >= MAX_VERIFIED) break
    const parsed = suggestionSchema.safeParse(entry)
    if (!parsed.success) continue
    const item: Suggestion = parsed.data
    if (!isNew(item, since)) continue
    const key = dedupKey(item)
    if (seen.has(key)) continue
    const row = rows.find((candidate) => candidate.chapter === item.chapter)
    const at = row ? anchor(row, item.quote) : null
    const checked = at ? verify(item, rows, at) : null
    if (!checked) continue
    seen.add(key)
    verified.push(checked)
  }
  return verified
}
