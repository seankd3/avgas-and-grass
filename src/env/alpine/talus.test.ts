import { wade } from '../water/lakeMargin'
import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, bank, random, stripDistance, strips } from '../../land'
import { ecology, inland } from '../../worldsim'
import { groundBatch } from '../groundBatch'
import { block, talus, tone, type Stone } from './talus'
import { lake } from '../../../tests/spots'

function recorder() {
  const points: number[][] = []
  return { points, sink: { color: new T.Color(), indices: [] as number[], vertex: (x: number, y: number, z: number) => points.push([x, y, z]) - 1 } }
}

it('buries every block skirt on the slopes below the Needle Pass headwall', () => {
  const rng = random(17)
  for (let k = 0; k < 200; k++) {
    const x = 3100 + rng() * 200, z = -9800 + rng() * 120
    const kind = (['slab', 'wedge', 'chip', 'cobble', 'boulder'] as Stone[])[k % 5]
    const size = 0.3 + rng() * 2.5
    const { points, sink } = recorder()
    const n = block(sink, rng, x, z, altitude, kind, size, rng() * 6, tone(x, z, 0.5, 0, rng))
    const sides = points.slice(points.length - 4 * n)
    for (let f = 0; f < n; f++) {
      const [a, b, c, d] = sides.slice(f * 4, f * 4 + 4)
      for (const p of [a, b]) expect(p[1]).toBeLessThan(altitude(p[0], p[2]) - 0.05)
      for (const p of [c, d]) expect(p[1]).toBeGreaterThan(altitude(p[0], p[2]) - 0.3)
    }
  }
})

/** Metres down from the nearest wall above, on ground too steep to hold rock at 16 m. */
function belowWall(x: number, z: number) {
  const rise = (u: number, v: number) => [(altitude(u + 16, v) - altitude(u - 16, v)) / 32, (altitude(u, v + 16) - altitude(u, v - 16)) / 32]
  const [gx, gz] = rise(x, z), run = Math.hypot(gx, gz)
  if (run > 0.05) for (let s = 0; s <= 68; s += 4)
    if (Math.hypot(...rise(x + (gx / run) * s, z + (gz / run) * s)) > 1.08) return s
}

it('sorts the fall below a wall, small pieces near it and large ones at the bottom', () => {
  const near: number[] = [], far: number[] = []
  // The walls around Needle Pass, and granite country north of home.
  for (const [a, b] of [[strips[7].x, strips[7].z], [2632, -19832], [9064, -2456]])
    for (let i = -3; i < 3; i++) for (let j = -3; j < 3; j++) {
      const left = (Math.floor(a / 128) + i) * 128, top = (Math.floor(b / 128) + j) * 128
      const pieces = new Map<string, [number, number]>()
      let at = ''
      const fall = talus(left, top, 128, { color: new T.Color(), indices: [],
        vertex: (x, _y, z, _value, _u, v = 0) => {
          if (!pieces.has(at + v)) pieces.set(at + v, [x, z])
          return pieces.size
        } })
      if (!fall) continue
      const rng = random(i * 71 + j)
      for (let k = 0; k < 1000; k++) {
        const x = left + rng() * 128, z = top + rng() * 128
        at = `${k}:`
        fall(x, altitude(x, z), z)
      }
      for (const [key, [x, z]] of pieces) {
        const down = belowWall(x, z), span = Number(key.split(':')[1])
        if (down === undefined) continue
        if (down < 20) near.push(span)
        if (down > 44) far.push(span)
      }
    }
  const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length
  expect(Math.min(near.length, far.length)).toBeGreaterThan(15)
  expect(mean(far)).toBeGreaterThan(1.2 * mean(near))
})

it('sheds rock, and brush only where the soil holds, off the mountain strips', () => {
  for (const s of [strips[7], strips[3]]) {
    let stones = 0
    for (let i = -2; i <= 1; i++)
      for (let j = -2; j <= 1; j++) {
        const x = Math.floor(s.x / 128 + i) * 128, z = Math.floor(s.z / 128 + j) * 128
        const g = groundBatch(x, z, 128)
        if (!g) continue
        expect(groundBatch(x, z, 128)!.getAttribute('position').array).toEqual(g.getAttribute('position').array)
        const p = g.getAttribute('position'), uv = g.getAttribute('uv')
        for (let k = 0; k < p.count; k++) {
          const px = p.getX(k), pz = p.getZ(k)
          if (strips.some((r) => stripDistance(r, px, pz) < 0)) throw Error('obstructed strip')
          // Brush quads carry atlas coordinates. High up they need soil, give or take the reach of a leaf.
          if (altitude(px, pz) > 600 && uv.getX(k) > 0) expect(ecology(px, pz)!.scree).toBeLessThan(0.7)
        }
        stones += p.count
        expect(p.count).toBeLessThan(65536)
      }
    expect(stones).toBeGreaterThan(800)
  }
})

it('keeps foreground boulders and satellite cobbles out of deep water and buried on simulated-world slopes and shorelines', async () => {
  // Stones and reeds may stand in the shallows, but nothing lies out in deep water.
  const water = lake(), shorePlots = [-1, 0, 1].flatMap(i => [-1, 0, 1].map(j =>
    groundBatch((Math.floor(water.x / 128) + i) * 128, (Math.floor(water.z / 128) + j) * 128, 128))).filter(g => !!g)
  const shorePlot = shorePlots.sort((a, b) => b.getAttribute('position').count - a.getAttribute('position').count)[0]
  const sp = shorePlot.getAttribute('position')
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), z = sp.getZ(i)
    expect(inland(x, z)).toBeLessThan(wade + 0.3)
    expect(bank(x, z)).toBeGreaterThan(0)
  }
  // Plot (-11392, -8192): every stone skirt foot vertex on steep slopes must stay buried below terrain.
  const slopePlot = groundBatch(-11392, -8192, 128)!
  const gp = slopePlot.getAttribute('position')
  const guv = slopePlot.getAttribute('uv')
  const gc = slopePlot.getAttribute('color')
  const gidx = slopePlot.getIndex()!
  const lum = (i: number) => gc.getX(i) + gc.getY(i) + gc.getZ(i)
  let skirtChecked = 0
  for (let k = 0; k + 5 < gidx.count; k += 6) {
    const a = gidx.getX(k), b = gidx.getX(k + 1), c = gidx.getX(k + 2)
    const d0 = gidx.getX(k + 3), d1 = gidx.getX(k + 4), d = gidx.getX(k + 5)
    if (d0 !== a || d1 !== c || guv.getX(a) > 0) continue
    // Stone skirt quads emit [base[j], base[k], upper[k], upper[j]] with base darkened by 0.22x.
    if (lum(a) < 0.35 * lum(c) && lum(b) < 0.35 * lum(d)) {
      for (const v of [a, b]) {
        const x = gp.getX(v), y = gp.getY(v), z = gp.getZ(v)
        expect(y).toBeLessThan(altitude(x, z) - 0.02)
        skirtChecked++
      }
    }
  }
  expect(skirtChecked).toBeGreaterThan(20)
}, 60000)
