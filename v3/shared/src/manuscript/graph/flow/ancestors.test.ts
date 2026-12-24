import { describe, expect, it } from 'vitest'
import { ancestors, type FlowLink } from './ancestors'

const link = (from: number, cause: string, due: number, effect: string): FlowLink => ({
  from,
  cause,
  due,
  effect,
})

const sorted = (links: readonly FlowLink[], n: number): number[] => [...ancestors(links, n)].sort((a, b) => a - b)

describe('ancestors', () => {
  it('没有指向 n 的连线时返回空集', () => {
    expect(sorted([link(1, '拾剑', 5, '遇敌')], 3)).toEqual([])
    expect(sorted([], 7)).toEqual([])
  })

  it('直接上游：兑现章等于 n 的连线，其埋设章入集，不含 n', () => {
    expect(sorted([link(2, '拾剑', 6, '御敌'), link(4, '结怨', 6, '被寻仇')], 6)).toEqual([2, 4])
  })

  it('继续向前需要章号与短语同时匹配', () => {
    const links = [
      link(5, '断剑', 9, '重铸'), // 5 → 9
      link(2, '遗物', 5, '断剑'), // 章号与短语都对，接到 2
      link(3, '旧事', 5, '异闻'), // 章号对、短语不对，不接
      link(1, '遗言', 4, '断剑'), // 短语对、章号不对，不接
    ]
    expect(sorted(links, 9)).toEqual([2, 5])
  })

  it('多级链路可以一路追到源头', () => {
    const links = [link(1, '甲', 3, '乙'), link(3, '乙', 8, '丙'), link(8, '丙', 12, '丁')]
    expect(sorted(links, 12)).toEqual([1, 3, 8])
  })

  it('不受边顺序影响', () => {
    const links = [link(1, '甲', 3, '乙'), link(3, '乙', 8, '丙'), link(8, '丙', 12, '丁')]
    const reversed = [...links].reverse()
    expect(ancestors(reversed, 12)).toEqual(ancestors(links, 12))
  })

  it('重复边只算一次', () => {
    const one = link(2, '遗物', 6, '断剑')
    const links = [one, { ...one }, link(1, '遗嘱', 2, '遗物'), link(1, '遗嘱', 2, '遗物')]
    expect(sorted(links, 6)).toEqual([1, 2])
  })

  it('分支汇聚：多条路径汇到同一章，各条都追到且不重复', () => {
    const links = [
      link(1, '甲', 4, '乙'),
      link(2, '丙', 4, '乙'), // 与 1 汇聚
      link(4, '乙', 7, '丁'),
      link(3, '戊', 7, '己'),
      link(7, '丁', 10, '庚'),
    ]
    expect(sorted(links, 10)).toEqual([1, 2, 4, 7])
  })

  it('同章不同短语的两条链互不遮挡（去重按章号+短语节点）', () => {
    const links = [
      link(1, '甲', 3, '甲'),
      link(3, '甲', 5, '丙'),
      link(2, '乙', 3, '乙'),
      link(3, '乙', 5, '丁'),
    ]
    expect(sorted(links, 5)).toEqual([1, 2, 3])
    // 任意顺序都不能漏掉其中一条链
    expect(ancestors([...links].reverse(), 5)).toEqual(ancestors(links, 5))
    expect(sorted([links[1], links[2], links[0], links[3]], 5)).toEqual([1, 2, 3])
  })

  it('同章同短语的多条上游仍全部追到', () => {
    const links = [link(1, '甲', 3, '乙'), link(2, '甲', 3, '乙'), link(3, '乙', 5, '丙')]
    expect(sorted(links, 5)).toEqual([1, 2, 3])
  })

  it('忽略非前向边：倒序边与自环边', () => {
    const links = [
      link(1, '甲', 5, '乙'),
      link(9, '乙', 5, '丙'), // 倒序，指向 5 也不算
      link(5, '丁', 5, '戊'), // 自环
    ]
    expect(sorted(links, 5)).toEqual([1])
    expect(sorted([link(6, '甲', 2, '乙')], 2)).toEqual([])
  })

  it('n 不在结果里：自环或倒序边也不会把 n 带进来', () => {
    const links = [link(6, '乙', 3, '甲'), link(3, '甲', 6, '丙'), link(6, '甲', 6, '丙')]
    expect(ancestors(links, 6).has(6)).toBe(false)
  })

  it('不会沿短语相同但方向无关的边扩散到旁支', () => {
    const links = [
      link(2, '断剑', 6, '重铸'),
      link(1, '遗物', 3, '断剑'), // 3 ≠ 2，旁支
      link(4, '断剑', 5, '试锋'), // 5 ≠ 2，旁支
    ]
    expect(sorted(links, 6)).toEqual([2])
  })
})
