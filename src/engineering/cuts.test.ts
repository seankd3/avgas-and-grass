import { describe, expect, test } from 'vitest'
import {
  blueprint, buildPart, compileAssembly, deserializeAssembly, emptyAssembly, addNode, evaluateLoads, type Hole, hardpoint, hexBolt, ktPlateBending, ktTension, ledger,
  lumber, materialAtTemp, materialBehind, notchSplit, partNode, type PartSpec, pose, readCuts, rotate, roundTube, serializeAssembly, sheetPlate, splitAcross, splitOutEnd,
  squareTube, tearOut, type Vec3, weakestLine, writeCuts,
} from './index'

const hole = (x: number, z: number, d: number, port = `h${x},${z}`): Hole => ({ kind: 'hole', port, xM: x / 1000, zM: z / 1000, diameterM: d / 1000, pilot: false })
const weak = (p: PartSpec, at: string) => p.section!.weak!.find((w) => w.at === at)!
const plate = (bores: number[][], o: { material?: 'al-6061-t6' | 'steel-4130' | 'cast-iron'; thicknessMm?: number } = {}) =>
  sheetPlate({ widthM: 0.6, heightM: 0.15, thicknessMm: o.thicknessMm ?? 6, material: o.material ?? 'al-6061-t6', bores: JSON.stringify(bores) })

/** The part held at its −X end by a rigid mount and loaded at `at` in its own frame. */
function cantilever(part: PartSpec, forceN: Vec3, at: Vec3, tempC = 20) {
  const mount = hardpoint({ widthMm: 200, thicknessMm: 20, holeMm: 10, material: 'steel-4130' })
  const c = compileAssembly(
    blueprint('cantilever').part('mount', mount, [-part.section!.lengthM / 2 - 0.1, 0, 0]).part('part', part).join('mount.face', part.type === 'sheet-plate' ? 'part.edge-a' : 'part.end-a', 'fixed').assembly,
  )
  return evaluateLoads(c, { gravity: 0, tempC, pointLoads: [{ part: 'part', forceN, at }] }).members.find((m) => m.part === 'part')!
}

describe('the section left at a cut', () => {
  test('a tube loses two bites of wall at a cross hole', () => {
    // 50 × 3 mm: A = 50² − 44² = 564 mm². A 10 mm hole takes 2 × 10 × 3 = 60 mm².
    const w = weak(squareTube({ sideMm: 50, wallMm: 3, lengthM: 1, material: 'al-6061-t6', holeMm: 10 }), 'hole-1')
    expect(w.areaM2 * 1e6).toBeCloseTo(504, 6)
    // I = (50⁴ − 44⁴)/12 = 208 492 mm⁴, less 2·(30·23.5² + 10·3³/12) = 33 180 mm⁴.
    expect(w.izM4 * 1e12).toBeCloseTo(208492 - 33180, 0)
  })
  test('a hole near one edge moves the centroid of what is left', () => {
    // 150 mm wide, one 30 mm hole 50 mm off centre: centroid −30·50/120 = −12.5 mm.
    const w = weak(plate([[0, 50, 30]]), 'drill-1')
    expect(w.areaM2 * 1e6).toBeCloseTo(120 * 6, 6)
    expect(w.shiftZM * 1000).toBeCloseTo(12.5, 9)
    // I/t = 150³/12 − (30³/12 + 30·50²) − 120·12.5² = 185 250 mm³.
    expect(w.iyM4 * 1e12).toBeCloseTo(6 * (281250 - 2250 - 75000 - 18750), 3)
    expect(w.zMaxM * 1000).toBeCloseTo(87.5, 9)
  })
  test('staggered holes give back s²/4g of width (Cochrane, AISC B4.3b)', () => {
    // 20 mm holes, gauge 50. In line both go: 40 mm. At a 40 mm step: 40 − 40²/200 = 32 mm.
    const lost = (step: number) => weakestLine([hole(0, 0, 20), hole(step, 50, 20)], 0).reduce((s, l) => s + l.widthM * 1000, 0)
    expect(lost(0)).toBeCloseTo(40, 9)
    expect(lost(40)).toBeCloseTo(32, 9)
    expect(lost(70)).toBeCloseTo(20, 9) // 70²/200 > 20: the straight line through one hole is weaker
    // Three in a zigzag: 60 − 2·(30²/200) = 51 mm, from whichever hole you start.
    const zig = [hole(0, -50, 20), hole(30, 0, 20), hole(0, 50, 20)]
    expect(weakestLine(zig, 1).reduce((s, l) => s + l.widthM * 1000, 0)).toBeCloseTo(51, 9)
  })
  test('stress crowding matches the published curves at known points', () => {
    expect(ktTension(1e-9, 1)).toBeCloseTo(3, 6) // Kirsch: a small hole in a wide plate
    expect(ktTension(0.5, 1)).toBeCloseTo(2.125, 9)
    // Out-of-plane bending: about 3 for a small hole in thick plate, (5 + 3ν)/(3 + ν) = 1.788 in thin.
    expect(ktPlateBending(1e-9, 1, 1e6)).toBeCloseTo(2.98, 2)
    expect(ktPlateBending(1e6, 1, 1e12)).toBeCloseTo(1.79, 3)
  })
})

describe('strength in service', () => {
  test('two 40 mm holes across a 150 mm plate crack it at a load the solid plate carries', () => {
    // 60 kN along a 150 × 6 plate is 67 MPa solid. Two holes at z = ±35 leave 70 × 6 = 420 mm²: 143 MPa.
    const solid = cantilever(plate([]), [60000, 0, 0], [0.3, 0, 0])
    expect(solid.status).toBe('ok')
    const drilled = cantilever(plate([[0, 35, 40], [0, -35, 40]]), [60000, 0, 0], [0.3, 0, 0])
    expect(drilled.at).toBe('drill-1')
    // Strip 70 (twice the edge distance is 80, the pitch 70): Kt = 2 + (1 − 4/7)³ = 2.0787 → 297 MPa.
    const nominal = 60000 / 420, peak = 2.0787 * nominal
    expect(drilled.maxStressMPa).toBeCloseTo(peak, 0)
    // Goodman, nothing to full: 1/SF = (297/0.9 + 143)/(2·310) = 0.763.
    expect(1 / drilled.safetyFactor).toBeCloseTo((peak / 0.9 + nominal) / 620, 3)
    expect(cantilever(plate([[0, 35, 40], [0, -35, 40]]), [80000, 0, 0], [0.3, 0, 0])).toMatchObject({ status: 'failed', at: 'drill-1' })
    expect(cantilever(plate([]), [80000, 0, 0], [0.3, 0, 0]).status).toBe('ok')
  })
  test('where a hole goes matters: on the centreline of a beam bent edgewise it costs little, near the edge a lot', () => {
    const sf = (z: number) => cantilever(plate([[-200, z, 20]]), [0, 0, 1000], [0.3, 0, 0]).safetyFactor
    const none = cantilever(plate([]), [0, 0, 1000], [0.3, 0, 0]).safetyFactor
    // Every plate has its corner holes: 584 N·m there is 25.6 MPa at the hole's edge, Kt 2.512, so 1/SF = (64.3/0.9 + 25.6)/620.
    expect(none).toBeCloseTo(6.38, 1)
    expect(sf(0)).toBeCloseTo(none, 9)
    // Off centre: 130 mm left, I = 1.185e6 mm⁴ about a centroid 9.2 mm over; 500 N·m is 33.4 MPa at 79.2 mm, Kt 2.037.
    expect(sf(60)).toBeCloseTo(5.68, 1)
  })
  test('a brittle part feels the whole stress peak, a ductile one bends first', () => {
    // 45 kN on 130 × 6 mm = 57.7 MPa net; Kt = 2 + (1 − 20/150)³ = 2.651 → 153 MPa against 214.
    const iron = cantilever(plate([[0, 0, 20]], { material: 'cast-iron' }), [45000, 0, 0], [0.3, 0, 0])
    expect(iron.maxStressMPa).toBeCloseTo(153, 0)
    expect(iron.safetyFactor).toBeCloseTo(214 / 152.9, 2)
    // Chromoly turns brittle below −45 °C: the same hole then costs it more margin.
    const steel = (t: number) => cantilever(plate([[0, 0, 20]], { material: 'steel-4130' }), [200000, 0, 0], [0.3, 0, 0], t)
    expect(steel(-50).safetyFactor).toBeLessThan(steel(20).safetyFactor)
  })
  test('a stock hole in a tube costs nothing until something goes through it', () => {
    const t = squareTube({ sideMm: 50, wallMm: 3, lengthM: 1, material: 'steel-4130', holeMm: 10 })
    const beam = (bolted: boolean) => {
      const wall = hardpoint({ widthMm: 200, thicknessMm: 20, holeMm: 10, material: 'steel-4130' })
      const tab = sheetPlate({ widthM: 0.05, heightM: 0.05, thicknessMm: 3, material: 'steel-4130', bores: '[[0,0,10]]', holeMm: 2 })
      const b = blueprint('beam').part('wall', wall, [-0.6, 0, 0]).part('part', t).join('wall.face', 'part.end-a', 'fixed')
      if (bolted) b.part('tab', tab).snap('tab.drill-1', 'part.hole-1', 'coaxial-bolts').bolt('tab.drill-1', 'part.hole-1', hexBolt({ diameterMm: 10, lengthMm: 80, torqueNm: 30 }))
      return evaluateLoads(compileAssembly(b.assembly), { gravity: 0, pointLoads: [{ part: 'part', forceN: [0, -1000, 0], at: [0.5, 0, 0] }] }).members.find((m) => m.part === 'part')!
    }
    expect(beam(false).at).toBeUndefined()
    expect(beam(true).at).toBe('hole-1')
    // 975 N·m on I = 175 312 mm⁴ is 139.0 MPa; Kt = 2 + 0.8³ = 2.512 → 349.3. 1/SF = (349.3/0.9 + 139.0)/(2·670).
    expect(beam(true).safetyFactor).toBeCloseTo(2.542, 2)
    expect(beam(false).safetyFactor).toBeCloseTo(435 / 119.9, 1)
  })
  test('undrilled stretches keep the strength they had', () => {
    // 1 kN down at the tip of 1 m of tube: 1000 N·m at the root, where there is no hole.
    const t = squareTube({ sideMm: 50, wallMm: 3, lengthM: 1, material: 'steel-4130', holeMm: 5 })
    const r = cantilever(t, [0, -1000, 0], [0.5, 0, 0])
    expect(r.at).toBeUndefined()
    expect(r.maxStressMPa).toBeCloseTo((1000 * 0.025) / 208492e-12 / 1e6, 0)
  })
})

describe('bolts near an edge', () => {
  test('the material behind a hole is measured the way the bolt pushes', () => {
    const p = plate([[250, 0, 20]])
    const from = (d?: Vec3) => materialBehind(p.stock!, p.cuts!, 'drill-1', d) * 1000
    expect(from([1, 0, 0])).toBeCloseTo(40, 9) // edge at 300, hole edge at 260
    expect(from([0, 0, 1])).toBeCloseTo(65, 9)
    expect(from([-1, 0, 0])).toBeCloseTo(540, 9)
    expect(from()).toBeCloseTo(40, 9)
    const pair = plate([[250, 0, 20], [200, 0, 20]])
    expect(materialBehind(pair.stock!, pair.cuts!, 'drill-1', [-1, 0, 0]) * 1000).toBeCloseTo(30, 9) // the next hole
  })
  test('formulas, by hand', () => {
    expect(tearOut(0.01, 0.004, 207)).toBeCloseTo(16560, 6) // 2 × 10 × 4 × 207
    expect(splitOutEnd(0.05, 0.038, 7.9)).toBeCloseTo(15010, 6) // 50 × 38 × 7.9
    expect(splitAcross(0.045, 0.09, 0.038)).toBeCloseTo(14 * 38 * Math.sqrt(90), 6) // he/(1 − he/h) = 45/0.5
  })
  /** A strap bolted to a mount through one loose bolt and pulled at it, the pull given in the strap's own axes. */
  function strap(part: PartSpec, port: string, pull: Vec3) {
    const h = part.ports.find((p) => p.id === port)!
    const mount = hardpoint({ widthMm: 200, thicknessMm: 20, holeMm: h.boltDiameterMm!, material: 'steel-4130' })
    const bolt = hexBolt({ diameterMm: h.boltDiameterMm!, lengthMm: 150, torqueNm: 1 })
    const c = compileAssembly(
      blueprint('strap').part('mount', mount).part('strap', part)
        .snap(`strap.${port}`, 'mount.hole', 'coaxial-bolts').bolt(`strap.${port}`, 'mount.hole', bolt).assembly,
    )
    const forceN = rotate(c.byPath.get('strap')!.pose.quaternion, pull)
    return evaluateLoads(c, { gravity: 0, pointLoads: [{ part: 'strap', forceN, at: h.position }] }).joints[0]
  }
  test('a bolt drilled too near the edge pulls out of the plate; the same bolt further in holds', () => {
    const at = (x: number) => sheetPlate({ widthM: 0.3, heightM: 0.15, thicknessMm: 3, material: 'al-6061-t6', bores: JSON.stringify([[x, 0, 12]]) })
    const near = strap(at(140), 'drill-1', [-12000, 0, 0]), far = strap(at(140), 'drill-1', [12000, 0, 0])
    // The mount pushes back against the pull: pulling toward −X drives the bolt out of the +X edge,
    // through 4 mm: 2 × 4 × 3 × 207 = 4.97 kN.
    expect(near.status).toBe('failed')
    expect(near.cause).toMatch(/hole tore out to the edge at drill-1, 4 mm of material behind it/)
    expect(near.safetyFactor).toBeCloseTo(4968 / near.bolt!.shearN, 3)
    expect(far.cause).not.toMatch(/edge/)
    expect(far.safetyFactor).toBeGreaterThan(1)
  })
  test('a bolt near the end of a timber splits it out along the grain', () => {
    const board = lumber({ widthMm: 38, depthMm: 90, lengthM: 1, material: 'sitka-spruce', holeMm: 12, holes: 2, cuts: writeCuts({ mitre: [0, 0], notches: [], holes: [[1, -480], [2, 300]] })! })
    const r = (port: string) => strap(board, port, [9000, 0, 0])
    // 20 mm of end: 20 × 38 × 7.9 = 6.0 kN. The other hole has 780 mm behind it.
    expect(r('hole-1').cause).toMatch(/split out the end along the grain at hole-1, 14 mm of wood/)
    expect(r('hole-1').status).toBe('failed')
    expect(r('hole-2').status).not.toBe('failed')
    // Pulled across the grain it splits at 14·38·√90 = 5.05 kN however far the end is.
    const across = strap(board, 'hole-2', [0, 9000, 0])
    expect(across.cause).toMatch(/split along the grain at hole-2/)
  })
})

describe('notched timber', () => {
  const beam = (cuts?: string) => lumber({ widthMm: 50, depthMm: 100, lengthM: 2, material: 'sitka-spruce', ...(cuts ? { cuts } : {}) })
  const notched = (face: 'top' | 'bottom', depth = 30) => beam(writeCuts({ mitre: [0, 0], notches: [[-900, 200, depth, face]] }))
  test('matches Eurocode 5 written out for an end notch', () => {
    // h = 100, h_ef = 50, x = 100 mm, V = 1 kN: k_v = 5/(√100·(√0.25 + 0.8·1·√(2 − 0.25))) = 0.3214.
    const kv = 5 / (10 * (0.5 + 0.8 * Math.sqrt(1.75)))
    const tau = (1.5 * 1000) / (50 * 50)
    expect(notchSplit(1000, 1000 * 0.1, 50 * 50e-6, { left: 0.5, depthM: 0.1 }, 7.9)).toBeCloseTo(tau / (kv * 7.9), 9)
    expect(notchSplit(-1000, -100, 50 * 50e-6, { left: 0.5, depthM: 0.1 }, 7.9)).toBe(0)
  })
  test('a notch in the stretched face splits; the same notch in the squeezed face does not', () => {
    // Held at −X and loaded down at the tip, the top is stretched.
    const at = (p: PartSpec) => cantilever(p, [0, -900, 0], [1, 0, 0])
    const plain = at(beam()), top = at(notched('top')), bottom = at(notched('bottom'))
    expect(plain.status).toBe('ok')
    expect(top.status).toBe('failed')
    expect(top.cause).toMatch(/split along the grain at notch 1/)
    expect(top.safetyFactor).toBeLessThan(bottom.safetyFactor)
    // Cut below, it is just a 70 mm deep beam at the mount: 1800 N·m on S = 50·70²/6.
    expect(bottom.maxStressMPa).toBeCloseTo((900 * 2) / ((0.05 * 0.07 ** 2) / 6) / 1e6, 0)
  })
  test('wood keeps its ledger: gross = left + removed, and the balance point moves away from the cut', () => {
    const p = notched('top'), whole = beam()
    const removed = 425 * 0.2 * 0.03 * 0.05
    expect(p.massKg + removed).toBeCloseTo(whole.massKg, 12)
    // Both together balance where the whole beam did.
    expect(p.massKg * p.com[0] + removed * -0.9).toBeCloseTo(0, 12)
    expect(p.massKg * p.com[1] + removed * 0.035).toBeCloseTo(0, 12)
  })
  test('refuses cuts that cannot be made', () => {
    const cut = (...n: [number, number, number, 'top' | 'bottom'][]) => () => beam(writeCuts({ mitre: [0, 0], notches: n }))
    expect(cut([0, 50, 97, 'top'])).toThrow(/5 mm of wood/)
    expect(cut([1200, 50, 20, 'top'])).toThrow(/misses/)
    expect(cut([0, 50, 20, 'top'], [20, 50, 20, 'bottom'])).toThrow(/overlaps/)
    expect(cut([-950, 50, 46, 'top'])).toThrow(/hole-1/)
    expect(() => beam('{"mitre":[80,0],"notches":[]}')).toThrow(/60°/)
    expect(() => beam('nonsense')).toThrow()
    expect(() => squareTube({ sideMm: 50, wallMm: 3, lengthM: 1, material: 'al-6061-t6', cuts: '{"mitre":[0,0],"notches":[[0,50,10,"top"]]}' })).toThrow(/Only timber/)
  })
})

describe('mass and balance of sawn stock', () => {
  /** Sum small blocks of the piece: a check that owes nothing to the closed forms. */
  function lumps(p: PartSpec, density: number) {
    const { lengthM: L, yM, zM, wallM, form } = p.stock!
    const slope = (end: 'a' | 'b') => p.cuts!.reduce((s, c) => (c.kind === 'mitre' && c.end === end ? c.slope : s), 0)
    const a = slope('a'), b = slope('b'), n = 120
    let m = 0
    const S = [0, 0, 0], I = [0, 0, 0, 0] // about the origin: xx yy zz xy
    for (let j = 0; j < n; j++)
      for (let k = 0; k < n; k++) {
        const y = ((j + 0.5) / n - 0.5) * yM, z = ((k + 0.5) / n - 0.5) * zM
        const solid = form === 'round-tube'
          ? Math.hypot(y, z) <= yM / 2 && Math.hypot(y, z) >= yM / 2 - wallM!
          : !wallM || Math.max(Math.abs(y), Math.abs(z)) >= yM / 2 - wallM
        if (!solid) continue
        const x0 = -L / 2 + a * y, x1 = L / 2 + b * y, dm = (density * yM * zM * (x1 - x0)) / n ** 2
        const mid = (x0 + x1) / 2, x2 = mid * mid + (x1 - x0) ** 2 / 12
        m += dm
        S[0] += dm * mid
        S[1] += dm * y
        I[0] += dm * (y * y + z * z)
        I[1] += dm * (x2 + z * z)
        I[2] += dm * (x2 + y * y)
        I[3] -= dm * mid * y
      }
    const [cx, cy] = [S[0] / m, S[1] / m]
    return { m, cx, cy, xx: I[0] - m * cy * cy, yy: I[1] - m * cx * cx, zz: I[2] - m * (cx * cx + cy * cy), xy: I[3] + m * cx * cy }
  }
  const cuts = writeCuts({ mitre: [20, 45], notches: [], holes: [] })!
  test.each([
    ['timber', lumber({ widthMm: 40, depthMm: 90, lengthM: 0.5, cuts }), 425],
    ['square tube', squareTube({ sideMm: 60, wallMm: 6, lengthM: 0.5, material: 'al-6061-t6', cuts }), 2700],
    ['round tube', roundTube({ odMm: 60, wallMm: 12, lengthM: 0.5, material: 'al-6061-t6', cuts }), 2700],
  ])('angled ends on %s agree with adding up small blocks', (_, p, density) => {
    const s = lumps(p, density)
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.012 * Math.max(Math.abs(b), 1e-3 * s.zz + 1e-9) + 1e-9)
    near(p.massKg, s.m)
    near(p.com[0], s.cx)
    near(p.com[1], s.cy)
    near(p.inertia[0], s.xx)
    near(p.inertia[4], s.yy)
    near(p.inertia[8], s.zz)
    near(p.inertia[1], s.xy)
  })
  test('the two pieces of an angled cut weigh and balance as the whole did', () => {
    const at = (l: number, mitre: [number, number]) => lumber({ widthMm: 40, depthMm: 90, lengthM: l, holes: 1, cuts: writeCuts({ mitre, notches: [], holes: [] })! })
    const left = at(0.6, [0, 30]), right = at(0.4, [30, 0]), whole = lumber({ widthMm: 40, depthMm: 90, lengthM: 1 })
    expect(left.massKg + right.massKg).toBeCloseTo(whole.massKg, 12)
    // Left piece's centre sits at −0.2 of the whole, the right's at +0.3.
    expect(left.massKg * (left.com[0] - 0.2) + right.massKg * (right.com[0] + 0.3)).toBeCloseTo(0, 12)
    expect(left.massKg * left.com[1] + right.massKg * right.com[1]).toBeCloseTo(0, 12)
  })
  test('the weight of an uneven part acts at its balance point', () => {
    const p = lumber({ widthMm: 100, depthMm: 200, lengthM: 1, cuts: writeCuts({ mitre: [0, 0], notches: [[300, 400, 90, 'top']] })! })
    const c = compileAssembly(
      blueprint('hang').part('mount', hardpoint({ widthMm: 200, thicknessMm: 20, holeMm: 10, material: 'steel-4130' }), [-0.6, 0, 0]).part('part', p).join('mount.face', 'part.end-a', 'fixed').assembly,
    )
    const j = evaluateLoads(c).joints[0]
    const point = (c.byPath.get('mount')!.spec.ports.find((q) => q.id === 'face')!.position[0] - 0.6 - 0.5) / 2
    expect(Math.abs(j.momentNm[2])).toBeCloseTo(p.massKg * 9.80665 * (p.com[0] - point), 4)
  })
})

describe('saved parts', () => {
  test('stock saved before there were cuts keeps the same params, mass and holes', () => {
    const old = buildPart('lumber', { widthMm: 90, depthMm: 40, lengthM: 1, material: 'sitka-spruce', holeMm: 9.525, holes: 2 })
    expect(old.params).not.toHaveProperty('cuts')
    expect(old.massKg).toBeCloseTo(425 * 0.09 * 0.04, 12)
    expect(old.ports.filter((p) => p.kind === 'bolt-hole').map((p) => p.position[0])).toEqual([-0.45, 0.45])
  })
  test('cut stock comes back from a save the same', () => {
    const p = lumber({ widthMm: 40, depthMm: 90, lengthM: 1, cuts: writeCuts({ mitre: [0, 25], notches: [[100, 60, 20, 'bottom']] })! })
    const a = addNode(emptyAssembly('cut'), partNode('p', p, pose()))
    expect(compileAssembly(deserializeAssembly(serializeAssembly(a))).parts[0].spec).toBe(p)
    expect(readCuts(writeCuts({ mitre: [0, 0], notches: [] }))).toEqual({ mitre: [0, 0], notches: [] })
  })
  test('stock smaller than its stock hole still loads', () => {
    for (const p of [
      () => lumber({ widthMm: 5, depthMm: 5, lengthM: 0.05 }), () => roundTube({ odMm: 5, wallMm: 0.5, lengthM: 0.01, material: 'steel-4130' }),
      () => sheetPlate({ widthM: 0.005, heightM: 0.005, thicknessMm: 1, material: 'steel-4130' }),
    ])
      for (const w of p().section!.weak!) expect(w.areaM2 > 0 && w.iyM4 > 0 && w.izM4 > 0).toBe(true)
  })
  test('the ledger refuses a hole the saw would run through', () => {
    const stock = { form: 'square-tube', lengthM: 1, yM: 0.05, zM: 0.05, wallM: 0.003 } as const
    expect(() => ledger(stock, [hole(480, 0, 10, 'hole-2')], { mitre: [0, 45], notches: [] })).toThrow(/runs through hole-2/)
    expect(materialAtTemp('sitka-spruce', 20).shearUltimateMPa).toBe(7.9)
  })
})
