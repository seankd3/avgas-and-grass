import { expect, it } from 'vitest'
import { grow, limbs, sample, slimmer, taper, treeForm, type Form, type Kind, type Point } from './treeForm'
import { random } from '../../land'

// Width ratios and base stem radius exactly as the prototype mesh uses them.
const ratio = { white: 0.32, black: 0.21, birch: 0.44, aspen: 0.36, poplar: 0.4, alder: 1.3, willow: 1.12, snag: 0.21 }
const ids: [Kind, number][] = [
  ...[0, 1, 2, 3].map((id) => ['white', id] as [Kind, number]),
  ...[4, 5, 6, 7].map((id) => ['black', id] as [Kind, number]),
  ['birch', 8], ['birch', 9], ['aspen', 10], ['poplar', 11], ['alder', 12], ['willow', 13], ['snag', 14], ['snag', 15],
]
const form = (kind: Kind, id: number) =>
  treeForm(kind, id, (kind === 'alder' || kind === 'willow' ? 0.0085 : 0.009) / ratio[kind])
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
    // Boughs still gather into whorls instead of spreading evenly.
    const heights = f.boughs.map((b) => b.start[1]).sort((a, b) => a - b)
    const gaps = heights.slice(1).filter((y, i) => y - heights[i] > 0.02).length
    expect(gaps).toBeGreaterThanOrEqual(6)
  }
  for (const id of [4, 5, 6, 7]) {
    const f = form('black', id)
    // A narrow spire that tapers all the way, with a dense top before its thin
    // leader. As wide above as in the middle, it reads as a post from the air.
    expect(reach(f, 0.45, 0.72)).toBeLessThan(0.85 * reach(f, 0, 0.35))
    expect(reach(f, 0.78, 0.9)).toBeGreaterThan(0.4 * reach(f, 0.45, 0.72))
    expect(reach(f, 0.78, 0.9)).toBeLessThan(0.85 * reach(f, 0.45, 0.72))
    expect(reach(f, 0.91, 1)).toBeLessThan(0.95 * reach(f, 0.78, 0.9))
    expect(reach(f, 0.96, 1)).toBeLessThan(0.55 * reach(f, 0.78, 0.9))
    // In metres: the species width ratio scales each prototype.
    expect(reach(f, 0.45, 0.72) * ratio.black).toBeLessThan(0.75 * reach(form('white', id - 4), 0.45, 0.72) * ratio.white)
  }
  for (const id of [8, 9]) {
    // Birch divides into at least two leaders.
    const f = form('birch', id)
    expect(f.limbs.length).toBeGreaterThanOrEqual(2)
    expect(f.marks.length).toBeGreaterThan(0)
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

it('fills the upper third without regular gaps up the leader', () => {
  for (let id = 0; id < 4; id++) {
    const { boughs } = form('white', id)
    expect(boughs).toHaveLength(152)
    const shoots = boughs.filter(b => !b.bare && b.start[1] > .67)
    expect(shoots.length).toBeGreaterThanOrEqual(40)
    // A gap of five percent would leave a metre of bare trunk on a
    // 20 m tree. The lower crown still has open space between whorls.
    for (let i = 1; i < shoots.length; i++)
      expect(shoots[i].start[1] - shoots[i - 1].start[1]).toBeLessThan(.04)
  }
})

it('matches the worked case of the growth guide for path, cap and taper', () => {
  // Every draw is 0.5, so nothing sways. Height 10 m, trunk radius 0.3 m.
  const half = () => .5
  const run: Point = [1.809811, 1.91981, 0], base: Point = [0, 4.57355, 0]
  const near = (a: number[], b: number[]) => a.forEach((x, i) => expect(Math.abs(x - b[i])).toBeLessThan(1e-4))
  const rough = grow(base, run, 12, -.012, 0, half, false), limb = grow(base, run, 12, -.012, 0, half)
  near(rough[6], [.904906, 5.501794, 0])
  near(limb[6], [.904906, 5.502355, 0])
  near(limb[12], [1.809811, 6.49336, 0])
  // The first fork leaves at 0.419 and is slimmer than its parent allows.
  const parent = taper(.113625, .419), fork = slimmer(.113625 * .382, parent)
  near([parent, .9 * parent / 1.28, fork], [.072413, .050915, .043405])
  // Its first shoot.
  near([taper(fork, .146667), slimmer(.061 * .113625, taper(fork, .146667))], [.039199, .006931])
  expect(slimmer(1, parent)).toBeCloseTo(.050915, 4)
})

it('hangs every side branch on the finished limb and keeps it slimmer', () => {
  for (const [kind, id] of ids.slice(8, 14)) {
    const width = ratio[kind], radius = (kind === 'alder' || kind === 'willow' ? .0085 : .009) / width
    const wood = random(id)
    for (const b of form(kind, id).boughs) {
      const { limb, twigs } = limbs(b, kind as 'birch', width, radius, wood)
      expect(limb.points[0]).toEqual([b.start[0], b.start[1] / width, b.start[2]])
      expect(limb.radius * 1.28).toBeLessThanOrEqual(.9 * b.girth + 1e-9)
      expect(twigs.length).toBe(kind === 'alder' || kind === 'willow' ? 1 : 3)
      for (const twig of twigs) {
        const root = sample(limb.points, twig.at)
        twig.points[0].forEach((x, i) => expect(Math.abs(x - root[i])).toBeLessThan(1e-6))
        expect(twig.radius * 1.28).toBeLessThanOrEqual(.9 * taper(limb.radius, twig.at) + 1e-9)
      }
    }
  }
})

it('starts every hardwood bough on the stem as it is drawn', () => {
  for (const [kind, id] of ids.slice(8, 14)) {
    const { limbs: stems, boughs } = form(kind, id)
    for (const { start: p } of boughs) {
      const miss = Math.min(...stems.flatMap(({ points }) => points.slice(1).map((b, i) => {
        const a = points[i], run = b.map((x, k) => x - a[k])
        const t = Math.max(0, Math.min(1, run.reduce((s, x, k) => s + x * (p[k] - a[k]), 0) / run.reduce((s, x) => s + x * x, 0)))
        return Math.hypot(...run.map((x, k) => a[k] + x * t - p[k]))
      })))
      expect(miss).toBeLessThan(1e-6)
    }
  }
})

it('grows finite wood at the extremes', () => {
  const bough = form('birch', 8).boughs[0]
  for (const length of [0, .5]) for (const rise of [-.4, 0, .6]) for (const girth of [0, 1]) for (const draw of [0, .5, .999999]) {
    const { limb, twigs } = limbs({ ...bough, length, rise, girth }, 'birch', .61, .015, () => draw)
    for (const { points, radius, angle } of [limb, ...twigs])
      for (const x of [...points.flat(), radius, angle]) expect(Number.isFinite(x)).toBe(true)
  }
  expect(sample([[0, 0, 0], [1, 2, 3]], 1)).toEqual([1, 2, 3])
  expect(taper(1, 1)).toBeCloseTo(.027)
  expect(grow([0, 0, 0], [0, 3, 0], 6, .1, .3, () => .5).flat().every(Number.isFinite)).toBe(true)
})
