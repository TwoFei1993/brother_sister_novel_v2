import { describe, expect, it } from 'vitest'
import type { EvidenceRow } from './schema'
import { verifySuggestions } from './evidence'

const rows: EvidenceRow[] = [
  {
    chapter: 1,
    text: '第一章开头。\n他递来那枚铜佩。\n第一章结尾。',
    excerpt: '他递来那枚铜佩。',
  },
  {
    chapter: 2,
    text: '林晚又名阿晚。\n她终于知道父亲是猎人。\n陈默收下了铜佩。\n阿晚。',
    excerpt: '林晚又名阿晚。她终于知道父亲是猎人。陈默收下了铜佩。阿晚。',
  },
  {
    chapter: 3,
    text: '她转身离开。\n她转身离开。',
    excerpt: '她转身离开。',
  },
  { chapter: 4, text: '只有正文有。\n全篇就此收尾。', excerpt: '全篇就此收尾。' },
]

const alias = { kind: 'alias', chapter: 2, quote: '林晚又名阿晚', name: '林晚', alias: '阿晚', role: '化名' }
const knowledge = {
  kind: 'knowledge',
  chapter: 2,
  quote: '她终于知道父亲是猎人',
  name: '她',
  fact: '父亲是猎人',
  source: '',
}
const cause = {
  kind: 'cause',
  chapter: 1,
  quote: '他递来那枚铜佩',
  cause: '递来那枚铜佩',
  due: 2,
  effect: '收下了铜佩',
  effectQuote: '陈默收下了铜佩',
}
const hint = { kind: 'hint', chapter: 2, quote: '林晚又名阿晚', desc: '铜佩是信物' }

describe('verifySuggestions', () => {
  it('通过的候选带一基行号，cause 另带结果行号', () => {
    const out = verifySuggestions([alias, knowledge, cause, hint], rows, 0)
    expect(out).toHaveLength(4)
    expect(out[0]).toMatchObject({ ...alias, line: 1 })
    expect(out[1]).toMatchObject({ ...knowledge, line: 2 })
    expect(out[2]).toEqual({ ...cause, line: 2, effectLine: 3 })
    expect(out[3]).toMatchObject({ ...hint, line: 1 })
  })

  it('非数组或空输入返回空', () => {
    expect(verifySuggestions(null, rows, 0)).toEqual([])
    expect(verifySuggestions({ graph: [alias] }, rows, 0)).toEqual([])
    expect(verifySuggestions([], rows, 0)).toEqual([])
  })

  it('逐条跳过坏数据，不拖累同批的好数据', () => {
    expect(verifySuggestions([null, 'x', { ...alias, role: '外号' }, { kind: 'nope' }, alias], rows, 0)).toHaveLength(1)
  })

  it('只接收 since 之后的新增候选；cause 的前因可在旧章但结果章必须是新的', () => {
    expect(verifySuggestions([alias, cause], rows, 1)).toEqual([
      { ...alias, line: 1 },
      { ...cause, line: 2, effectLine: 3 },
    ])
    expect(verifySuggestions([cause], rows, 1)).toEqual([{ ...cause, line: 2, effectLine: 3 }])
    expect(verifySuggestions([cause], rows, 2)).toEqual([])
    const later = { ...cause, due: 4, effect: '就此收尾', effectQuote: '全篇就此收尾' }
    expect(verifySuggestions([later], rows, 2)).toEqual([{ ...later, line: 2, effectLine: 2 }])
    expect(verifySuggestions([later], rows, 4)).toEqual([])
  })

  it('引文必须同时见于本章 text 与 excerpt', () => {
    const onlyText = { ...hint, chapter: 4, quote: '只有正文有' }
    const onlyExcerpt = {
      ...hint,
      chapter: 1,
      quote: '不在摘录',
    }
    expect(verifySuggestions([onlyText, onlyExcerpt], rows, 0)).toEqual([])
  })

  it('引文在 text 中不唯一、跨行、为空或所在章缺失时丢弃', () => {
    const twin = { ...hint, chapter: 3, quote: '她转身离开' }
    const multiline = { ...hint, desc: '跨行', chapter: 1, quote: '开头。\n他递来' }
    const otherLine = { ...hint, desc: '缺失章', chapter: 9 }
    const empty = { ...hint, quote: '' }
    expect(verifySuggestions([twin, multiline, empty, otherLine], rows, 0)).toEqual([])
  })

  it('别名原句必须同时含姓名与别名', () => {
    expect(verifySuggestions([{ ...alias, alias: '晚儿' }], rows, 0)).toEqual([])
    expect(verifySuggestions([{ ...alias, name: '林曼' }], rows, 0)).toEqual([])
  })

  it('认知必须含姓名与事实', () => {
    expect(verifySuggestions([{ ...knowledge, fact: '母亲是猎人' }], rows, 0)).toEqual([])
    expect(verifySuggestions([{ ...knowledge, name: '林曼' }], rows, 0)).toEqual([])
  })

  it('亲历（source 为空串）通过', () => {
    expect(verifySuggestions([knowledge], rows, 0)).toEqual([{ ...knowledge, line: 2 }])
  })

  it('非空来源必须逐字出现在原句里', () => {
    const told: EvidenceRow = {
      chapter: 5,
      text: '林晚听陈默说父亲是猎人。\n结尾。',
      excerpt: '林晚听陈默说父亲是猎人。',
    }
    const heard = {
      kind: 'knowledge',
      chapter: 5,
      quote: '林晚听陈默说父亲是猎人',
      name: '林晚',
      fact: '父亲是猎人',
      source: '陈默',
    }
    const heardRows = [...rows, told]
    expect(verifySuggestions([heard], heardRows, 0)).toEqual([{ ...heard, line: 1 }])
    expect(verifySuggestions([{ ...heard, source: '王五' }], heardRows, 0)).toEqual([])
  })

  it('前因须含前因短语，后果须含后果短语且结果章大于前因章', () => {
    expect(verifySuggestions([{ ...cause, cause: '扔掉铜佩' }], rows, 0)).toEqual([])
    expect(verifySuggestions([{ ...cause, effect: '扔掉铜佩' }], rows, 0)).toEqual([])
    expect(verifySuggestions([{ ...cause, due: 1, effectQuote: '他递来那枚铜佩' }], rows, 0)).toEqual([])
    expect(verifySuggestions([{ ...cause, due: 9 }], rows, 0)).toEqual([])
  })

  it('后果引文同样要单行、唯一且见于 text 与 excerpt', () => {
    expect(verifySuggestions([{ ...cause, due: 3, effectQuote: '她转身离开' }], rows, 0)).toEqual([])
    expect(verifySuggestions([{ ...cause, due: 4, effectQuote: '只有正文有' }], rows, 0)).toEqual([])
  })

  it('去掉重复候选', () => {
    const sameDesc = { ...hint, quote: '阿晚' }
    expect(verifySuggestions([hint, sameDesc, { ...hint, desc: '阿晚是林晚' }], rows, 0)).toEqual([
      { ...hint, line: 1 },
      { ...hint, desc: '阿晚是林晚', line: 1 },
    ])
  })

  it('最多检查前 32 项，去重后最多 8 条', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      ...hint,
      chapter: 2,
      quote: '林晚又名阿晚',
      desc: `伏笔${i}`,
    }))
    expect(verifySuggestions(many, rows, 0)).toHaveLength(8)
    expect(verifySuggestions([...many.slice(0, 32), alias], rows, 0).some((v) => v.kind === 'alias')).toBe(false)
  })
})
