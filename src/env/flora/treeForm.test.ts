import { expect, it } from 'vitest'
import { treeForm, type Form, type Kind } from './treeForm'

// Width ratios and base stem radius exactly as the prototype mesh uses them.
const ratio = { white: 0.32, black: 0.21, birch: 0.61, aspen: 0.44, poplar: 0.51, alder: 1.3, willow: 1.12, snag: 0.21 }
const ids: [Kind, number][] = [
  ...[0, 1, 2, 3].map((id) => ['white', id] as [Kind, number]),
  ...[4, 5, 6, 7].map((id) => ['black', id] as [Kind, number]),
  ['birch', 8], ['birch', 9], ['aspen', 10], ['poplar', 11], ['alder', 12], ['willow', 13], ['snag', 14], ['snag', 15],
]
const form = (kind: Kind, id: number) =>
  treeForm(kind, id, (kind === 'alder' || kind === 'willow' ? 0.019 : 0.009) / ratio[kind], ratio[kind])
// Furthest bough end from the trunk axis within a band of crown heights.
function reach({ boughs }: Form, low: number, high: number) {
  let r = 0
  for (const { start, angle, length } of boughs)
    if (start[1] >= low && start[1] < high)
      r = Math.max(r, Math.hypot(start[0] + Math.cos(angle) * length, start[2] + Math.sin(angle) * length))
  return r
}

it('keeps every station inside the unit envelope and above the ground', () => {
  for (const [kind, id] of ids) {
    const f = form(kind, id)
    expect(f.boughs.length).toBeGreaterThan(0)
    for (const b of f.boughs) {
      for (const v of [...b.start, b.angle, b.t, b.length, b.rise, b.spread]) expect(Number.isFinite(v)).toBe(true)
      expect(b.t).toBeGreaterThanOrEqual(0)
      expect(b.t).toBeLessThanOrEqual(1)
      expect(reach({ ...f, boughs: [b] }, -1, 2)).toBeLessThanOrEqual(0.53)
      expect(b.start[1] + b.rise).toBeLessThanOrEqual(1)
      if (!b.bare) expect(b.start[1] + b.rise - 1.15 * b.spread).toBeGreaterThan(-0.001)
    }
    for (const { points } of f.limbs)
      for (const [x, y, z] of points) {
        expect(Math.hypot(x, z)).toBeLessThan(0.45)
        expect(y).toBeLessThanOrEqual(1)
      }
  }
})

it('gives the two spruces and the two common hardwoods distinct silhouettes', () => {
  for (const id of [0, 1, 2, 3]) {
    const f = form('white', id)
    // A broad skirt under a tapering top, with open gaps between whorls.
    expect(reach(f, 0, 0.35)).toBeGreaterThan(1.9 * reach(f, 0.7, 1))
    const heights = f.boughs.map((b) => b.start[1]).sort((a, b) => a - b)
    const gaps = heights.slice(1).filter((y, i) => y - heights[i] > 0.035).length
    expect(gaps).toBeGreaterThanOrEqual(6)
  }
  for (const id of [4, 5, 6, 7]) {
    const f = form('black', id)
    // A narrow spire carrying a wider tufted head.
    expect(reach(f, 0.8, 1)).toBeGreaterThan(1.3 * reach(f, 0.45, 0.72))
    // In metres: the species width ratio scales each prototype.
    expect(reach(f, 0.45, 0.72) * ratio.black).toBeLessThan(0.75 * reach(form('white', id - 4), 0.45, 0.72) * ratio.white)
  }
  for (const id of [8, 9]) {
    // A dominant leader stands above its neighbours in each birch.
    const f = form('birch', id)
    const tops = f.limbs.map(limb => limb.points.at(-1)![1]).filter(y => y > .5)
    expect(tops.length).toBeGreaterThanOrEqual(2)
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(.1)
    expect(f.marks.filter((m) => m.scar).length).toBeGreaterThan(0)
  }
  // Aspen holds its crown high on a straight bole.
  const aspen = form('aspen', 10)
  expect(Math.min(...aspen.boughs.map((b) => b.start[1]))).toBeGreaterThan(0.44)
  expect(aspen.limbs).toHaveLength(1)
  expect(Math.max(...aspen.limbs[0].points.map(([x]) => Math.abs(x)))).toBeLessThan(0.02)
})

it('fans willow low and wide while alder stands as a leaning stool', () => {
  const alder = form('alder', 12),
    willow = form('willow', 13)
  const tops = (f: Form) => f.limbs.map((l) => l.points[l.points.length - 1])
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  expect(alder.limbs.length).toBeGreaterThanOrEqual(4)
  expect(mean(tops(willow).map((p) => p[1]))).toBeLessThan(0.8 * mean(tops(alder).map((p) => p[1])))
  expect(mean(tops(willow).map((p) => Math.hypot(p[0], p[2])))).toBeGreaterThan(mean(tops(alder).map((p) => Math.hypot(p[0], p[2]))))
  // Alder stems share one lean: their tops sit to one side of the root.
  const [x, z] = [mean(tops(alder).map((p) => p[0])), mean(tops(alder).map((p) => p[2]))]
  expect(Math.hypot(x, z)).toBeGreaterThan(0.08)
})

it('places fork scars on a bounded segment of the parent birch', () => {
  for (const id of [8, 9]) {
    const { limbs, marks } = form('birch', id)
    for (const mark of marks) {
      if (!mark.scar) continue
      expect(limbs).toContain(mark.limb)
      expect(mark.segment).toBeGreaterThan(0)
      expect(mark.segment).toBeLessThan(mark.limb.points.length)
      expect(mark.height).toBeGreaterThan(0)
      expect(mark.t).toBeGreaterThanOrEqual(mark.height)
      expect(mark.t).toBeLessThanOrEqual(1)
    }
  }
})

it('builds the same form every time', () => {
  for (const [kind, id] of ids) expect(form(kind, id)).toEqual(form(kind, id))
})

it('keeps the paired spruce projections on one leader and feathers the white spruce tips', () => {
  for (let id = 0; id < 8; id++) {
    const { limbs, boughs } = form(id < 4 ? 'white' : 'black', id)
    // The two side projections can differ by twice the radial bow.
    // Keep their top centres within a texel or so of the 96 px card.
    const [x, , z] = limbs[0].points.at(-1)!
    expect(2 * 96 * Math.hypot(x, z)).toBeLessThan(3)
    if (id < 4) {
      const leaders = boughs.filter(b => b.t >= 0.94 && !b.bare)
      expect(leaders.length).toBeGreaterThanOrEqual(2)
      expect(leaders.some(b => b.start[1] + b.rise > 0.96)).toBe(true)
    }
  }
})

it('fills the upper third without extra boughs or regular gaps up the leader', () => {
  for (let id = 0; id < 4; id++) {
    const { boughs } = form('white', id)
    expect(boughs).toHaveLength(90)
    const shoots = boughs.filter(b => !b.bare && b.start[1] > .67)
    expect(shoots.length).toBeGreaterThanOrEqual(28)
    // A gap of five percent would leave a metre of bare trunk on a
    // 20 m tree. The lower crown still has open space between whorls.
    for (let i = 1; i < shoots.length; i++)
      expect(shoots[i].start[1] - shoots[i - 1].start[1]).toBeLessThan(.05)
  }
})
