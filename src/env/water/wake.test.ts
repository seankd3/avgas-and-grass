import { expect, it } from 'vitest'
import { hullWake } from './wake'

const wet = { x: 5, z: 20, beam: .5, depth: 10, run: 8, slide: 0, flowX: 1, flowZ: 0, into: .6, y: .1, spray: .2 }

it('carries old foam with the water and preserves the gap between skips', () => {
  const wake = hullWake()
  const path = wake.uniforms.keelPath.value
  wake.update(0, [wet])
  wake.update(.1, [{ ...wet, z: 19 }])
  wake.update(.2, [])
  wake.update(.3, [{ ...wet, z: 17 }])
  expect(path[0].y).toBe(17)
  expect(path[1].w).toBe(0)
  expect(path[2].y).toBe(19)
  expect(path[2].x).toBeCloseTo(5.2)
  expect(path[2].w).toBeGreaterThan(0)
  expect(path[2].y).toBeLessThan(path[3].y)
  expect(path[2].w).toBeGreaterThan(path[3].w)
  wake.update(5)
  expect(path.every(k => k.w === 0)).toBe(true)
  const bounds = wake.uniforms.keelBounds.value
  expect(bounds.x).toBeGreaterThan(bounds.z)
})

it('keeps the same track through turns at different frame rates', () => {
  const record = (fps: number) => {
    const wake = hullWake()
    for (let i = 0; i <= 5 * fps; i++) {
      const t = i / fps
      wake.update(t, [{ ...wet, x: Math.cos(t) * 8, z: Math.sin(t) * 8 }])
    }
    const path = wake.uniforms.keelPath.value.filter(k => k.w > 0)
    expect(path.length).toBeGreaterThanOrEqual(15)
    for (const k of path) expect(k.toArray().every(Number.isFinite)).toBe(true)
    return path
  }
  const reference = record(120)
  for (const fps of [30, 60]) {
    const trail = record(fps)
    for (const point of reference) {
      const miss = Math.min(...trail.map(q => Math.hypot(q.x - point.x, q.y - point.y)))
      expect(miss).toBeLessThan(.4)
    }
  }
})
