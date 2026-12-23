// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, bank, random, stripDistance, strips } from '../../land'
import { inland, loadRegion } from '../../worldsim'
import { groundBatch } from '../groundBatch'
import { block, tone, type Stone } from './talus'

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

it('sheds rock above the brush line without brush, off the mountain strips', () => {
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
          // Brush quads carry atlas coordinates. None above 575 m.
          if (altitude(px, pz) > 600) expect(uv.getX(k)).toBeLessThanOrEqual(0)
        }
        stones += p.count
        expect(p.count).toBeLessThan(65536)
      }
    expect(stones).toBeGreaterThan(2000)
  }
})

it('preserves baseline brush placement across non-talus valley plots', () => {
  const g = groundBatch(384, -1152, 128)!
  const p = g.getAttribute('position'), uv = g.getAttribute('uv'), nrm = g.getAttribute('normal')
  let brushVerts = 0
  let tussockVerts = 0
  let hash = 2166136261
  let roots = 2166136261
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) > 0) {
      if (uv.getX(i) < 0.5 && nrm.getY(i) < 0.9) {
        tussockVerts++
        continue
      }
      // Both the original crossed cards and the paired sprays straddle
      // the same root. Track placement separately from the fan shape.
      if (brushVerts % 8 === 0) {
        for (const pair of [p.getX(i) + p.getX(i + 1), p.getY(i) * 2, p.getZ(i) + p.getZ(i + 1)]) {
          roots = Math.imul(roots ^ Math.round(pair * 5), 16777619) >>> 0
        }
      }
      brushVerts++
      for (const v of [Math.round(p.getX(i) * 1000), Math.round(p.getY(i) * 1000), Math.round(p.getZ(i) * 1000)]) {
        hash = Math.imul(hash ^ v, 16777619) >>> 0
      }
    }
  }
  expect(brushVerts).toBe(6072)
  expect(roots).toBe(2549618687)
  expect(hash).toBe(2329254634)
  // Post-pass mid-range forest-floor grass tussocks sit on their own RNG stream.
  expect(tussockVerts).toBeGreaterThan(200)
  expect(tussockVerts % 8).toBe(0)
  expect(p.count).toBeLessThan(65536)
  expect(g.index!.count / 3).toBeLessThanOrEqual(32000)
})

it('keeps foreground boulders and satellite cobbles dry and buried on simulated-world slopes and shorelines', async () => {
  await loadRegion(async (r, c) =>
    gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)),
  )
  // Plot (10752, -7040): shoreline prop footprints must stay clear of inland water.
  const shorePlot = groundBatch(10752, -7040, 128)!
  const sp = shorePlot.getAttribute('position')
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i), z = sp.getZ(i)
    expect(inland(x, z)).toBe(0)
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
