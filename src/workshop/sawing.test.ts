import R from '@dimforge/rapier3d-compat'
import * as T from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import * as E from '../engineering'
import { resize } from './design'
import { hullPoints, leanEnds, sawnTimber } from './sawn'
import { notch, saw } from './tools'
import { Trial } from './trial'

beforeAll(async () => {
  await R.init()
})
const one = (part: E.PartSpec, at = E.pose([2, 0, 3], E.quatFromAxisAngle([0, 1, 0], 1))) => {
  const node = E.partNode('stock', part, at)
  return { a: E.addNode(E.emptyAssembly('Cut'), node), node }
}
const only = (a: E.Assembly) => a.nodes[0] as E.PartNode
const holes = (a: E.Assembly) => {
  const p = E.compileAssembly(a).parts[0]
  return Object.fromEntries(p.spec.ports.filter((q) => q.kind === 'bolt-hole').map((q) => [q.id, E.worldPort(p, q.id).position]))
}
const tube = E.squareTube({ sideMm: 50, wallMm: 3, lengthM: 1, material: 'al-6061-t6', holeMm: 8, holes: 5 })
const board = E.lumber({ widthMm: 40, depthMm: 90, lengthM: 1, holes: 3 })

describe('sawing', () => {
  it('leaves every hole where it was drilled', () => {
    const { a, node } = one(tube)
    const before = holes(a), after = holes(saw(a, node, 700))
    // Holes sit at 20, 260, 500, 740 and 980 mm from the datum end; the last two go with the offcut.
    expect(Object.keys(after)).toEqual(['hole-1', 'hole-2', 'hole-3'])
    for (const id of Object.keys(after)) expect(E.distance(before[id], after[id])).toBeLessThan(1e-9)
  })
  it('takes the right weight at an angle, twice over, and keeps the datum end', () => {
    const { a, node } = one(tube)
    const once = saw(a, node, 700, 30), twice = saw(once, only(once), 400, -45)
    expect(only(once).part.massKg).toBeCloseTo(0.7 * tube.massKg, 12)
    expect(only(twice).part.massKg).toBeCloseTo(0.4 * tube.massKg, 12)
    const datum = (v: E.Assembly) => E.worldPort(E.compileAssembly(v).parts[0], 'end-a').position
    expect(E.distance(datum(a), datum(twice))).toBeLessThan(1e-9)
    // The top is left long at +30°, so the piece balances past its middle and above its centreline.
    const { com, ports } = only(once).part
    expect(com[0]).toBeGreaterThan(0)
    expect(com[1]).toBeGreaterThan(0)
    const n = ports.find((p) => p.id === 'end-b')!.normal
    expect(n[0]).toBeCloseTo(Math.cos(Math.PI / 6), 9)
    expect(n[1]).toBeCloseTo(-0.5, 9)
  })
  it('leaves the part alone when the cut cannot be made', () => {
    const { a, node } = one(tube)
    const was = E.serializeAssembly(a)
    for (const [mm, deg] of [[0, 0], [1000, 0], [1200, 0], [NaN, 0], [990, 45], [500, 0], [700, 80]] as const) expect(() => saw(a, node, mm, deg)).toThrow()
    expect(() => saw(a, node, 500)).toThrow(/run through hole-3/)
    const b = one(board)
    expect(() => notch(b.a, b.node, 0, 60, 45, 'top')).toThrow(/hole-2/)
    expect(() => notch(b.a, b.node, 200, 60, 89, 'top')).toThrow(/5 mm/)
    expect(() => saw(...([one(E.shaft({ diameterMm: 20, lengthM: 1 }))].map((s) => [s.a, s.node, 400, 20])[0] as Parameters<typeof saw>))).toThrow(/square/)
    expect(E.serializeAssembly(a)).toBe(was)
    expect(only(a).part).toBe(tube)
  })
  it('refuses to saw off a hole that holds a bolt', () => {
    const plate = E.sheetPlate({ widthM: 0.2, heightM: 0.1, thicknessMm: 4, material: 'al-6061-t6', holeMm: 8 })
    const a = E.blueprint('Joined').part('stock', tube).part('plate', plate)
      .snap('plate.hole-1', 'stock.hole-5', 'coaxial-bolts').bolt('plate.hole-1', 'stock.hole-5', E.hexBolt({ diameterMm: 8, lengthMm: 80, torqueNm: 12 })).assembly
    expect(() => saw(a, only(a), 600)).toThrow()
  })
  it('trims through a notch and drops one in the offcut', () => {
    const { a, node } = one(board)
    const cut = notch(notch(a, node, 200, 100, 30, 'top'), only(notch(a, node, 200, 100, 30, 'top')), -200, 60, 20, 'bottom')
    const through = only(saw(cut, only(cut), 700)).part, off = only(saw(cut, only(cut), 600)).part
    // The notch ran 650 to 750 mm from the datum: a cut at 700 leaves half of it, one at 600 none.
    const wood = 425 * 0.04
    expect(through.massKg).toBeCloseTo(wood * (0.7 * 0.09 - 0.05 * 0.03 - 0.06 * 0.02), 9)
    expect(off.massKg).toBeCloseTo(wood * (0.6 * 0.09 - 0.06 * 0.02), 9)
  })
  it('drills the piece afresh when asked for another number of holes', () => {
    const { a, node } = one(tube)
    const cut = saw(a, node, 700)
    expect(Object.keys(holes(resize(cut, 'stock', { holes: 4 })))).toHaveLength(4)
  })
})

describe('the shape of a cut piece', () => {
  /** Volume inside a closed mesh, by the divergence theorem. */
  const volume = (g: T.BufferGeometry) => {
    const m = g.index ? g.toNonIndexed() : g, p = m.getAttribute('position')
    const [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
    let v = 0
    for (let i = 0; i < p.count; i += 3) v += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6
    return v
  }
  it('draws the wood it weighs', () => {
    const { a, node } = one(board)
    let v = notch(a, node, 200, 100, 30, 'top')
    v = notch(v, only(v), -460, 80, 20, 'bottom')
    v = saw(v, only(v), 850, 25)
    const p = only(v).part
    const bolts = p.cuts!.filter((c) => c.kind === 'hole').length
    // The bolt holes are drawn but left in the catalogue weight.
    const drilled = bolts * Math.PI * (0.009525 / 2) ** 2 * 0.04
    expect(volume(sawnTimber(p)!)).toBeCloseTo(p.massKg / 425 - drilled, 6)
    expect(sawnTimber(board)).toBeUndefined()
  })
  it('leans tube ends without changing how much tube there is', () => {
    const { a, node } = one(tube)
    const p = only(saw(a, node, 700, 40)).part
    const box = () => new T.BoxGeometry(0.7, 0.05, 0.05)
    expect(volume(leanEnds(p, box()))).toBeCloseTo(volume(box()), 9)
    const g = leanEnds(p, box())
    g.computeBoundingBox()
    expect(g.boundingBox!.max.x).toBeCloseTo(0.35 + 0.025 * Math.tan((40 * Math.PI) / 180), 6)
  })
  it.each([['notched board', 0], ['angled board', 25]])('moves in a test run with the balance of the %s', (_, deg) => {
    const { a, node } = one(board, E.pose())
    let v = notch(a, node, 150, 100, 40, 'top')
    v = saw(v, only(v), 850, deg)
    const p = E.compileAssembly(v).parts[0]
    const run = new Trial(E.createMachineRuntime(v), 'runway')
    try {
      expect(!!hullPoints(p.spec)).toBe(deg !== 0)
      const col = run.body.collider(0)
      expect(run.body.mass()).toBeCloseTo(p.massKg, 5)
      expect(run.body.worldCom().x - col.translation().x).toBeCloseTo(p.spec.com[0], 5)
      expect(run.body.worldCom().y - col.translation().y).toBeCloseTo(p.spec.com[1], 5)
      const i = run.body.effectiveAngularInertia()
      expect(i.m11).toBeCloseTo(p.inertia[0], 5)
      expect(i.m12).toBeCloseTo(p.inertia[1], 5)
      expect(i.m33).toBeCloseTo(p.inertia[8], 5)
    } finally {
      run.dispose()
    }
  })
})
