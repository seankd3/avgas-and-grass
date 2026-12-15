import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, random, stripDistance, strips } from '../../land'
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
          if (altitude(px, pz) > 600) expect(uv.getX(k)).toBe(0)
        }
        stones += p.count
        expect(p.count).toBeLessThan(65536)
      }
    expect(stones).toBeGreaterThan(2000)
  }
})

it('preserves baseline brush placement across non-talus valley plots', () => {
  const g = groundBatch(384, -1152, 128)!
  const p = g.getAttribute('position'), uv = g.getAttribute('uv')
  let brushVerts = 0
  let hash = 2166136261
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) > 0) {
      brushVerts++
      for (const v of [Math.round(p.getX(i) * 1000), Math.round(p.getY(i) * 1000), Math.round(p.getZ(i) * 1000)]) {
        hash = Math.imul(hash ^ v, 16777619) >>> 0
      }
    }
  }
  expect(brushVerts).toBe(6072)
  expect(hash).toBe(503223136)
})
