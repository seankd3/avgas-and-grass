import { Color, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { driftwood } from './driftwood'

// A large stem on the Spruce Creek wash line, on a flat test bed.
function stranded(vertices: number, triangles: number) {
  const points: Vector3[] = [], normals: Vector3[] = [], uv: number[][] = [], indices: number[] = []
  const x = 169.9, z = -218.89, angle = -2.05
  const log = driftwood(() => .15, new Color(0xbfa88a), x, .24, z, angle, 9.86, .27, 0, false)!
  const ok = log.emit({
    color: new Color(), indices,
    fits: (v, t) => points.length + v <= vertices && indices.length + 3 * t <= triangles * 3,
    vertex(x, y, z, _value, u, v, nx = 0, ny = 1, nz = 0) {
      uv.push([u, v])
      normals.push(new Vector3(nx, ny, nz))
      return points.push(new Vector3(x, y, z)) - 1
    },
  })
  const axis = new Vector3(Math.cos(angle), 0, Math.sin(angle))
  const distance = points.map(p => p.clone().sub(new Vector3(x, 0, z)).dot(axis))
  return { points, normals, uv, indices, distance, ok, axis }
}

it('keeps lifted bark and splinters connected, inside the checked log length', () => {
  const log = stranded(180, 200)
  const { points, normals, uv, distance, indices, axis } = log
  expect(log.ok).toBe(true)
  expect(stranded(180, 200)).toEqual(log)
  expect(Math.min(...distance)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...distance)).toBeLessThanOrEqual(9.86 + .001)
  const butt = uv.findIndex(([u]) => u === -20)
  const tip = uv.findIndex(([u, v], i) => i > butt && u === -20 && v === 0)
  const sides = tip - butt - 1
  const extra = tip + sides + 1
  expect(sides).toBeGreaterThanOrEqual(7)
  // Smooth radial unit normals along trunk rings, axial normals on cap centers.
  for (let i = 0; i < butt; i++) {
    expect(normals[i].length()).toBeCloseTo(1, 4)
    expect(Math.abs(normals[i].dot(axis))).toBeLessThan(1e-4)
  }
  expect(normals[butt].dot(axis)).toBeCloseTo(-1, 4)
  expect(normals[tip].dot(axis)).toBeCloseTo(1, 4)
  expect(distance.slice(extra).filter(d => d < distance[butt] - .08).length).toBeGreaterThan(1)
  expect(distance.slice(extra).some(d => d > 1)).toBe(true)
  for (let i = extra; i < points.length; i += 4) {
    const a = points[i]
    const b = points[i + 1].clone().sub(a), c = points[i + 2].clone().sub(a)
    const d = points[i + 3].clone().sub(a)
    expect(Math.abs(b.cross(c).dot(d))).toBeGreaterThan(1e-8)
  }
  // No partially emitted shard if either buffer runs out.
  const solid = indices.length - (points.length - extra) * 3
  for (const limited of [stranded(extra + 3, 200), stranded(180, solid / 3 + 3)]) {
    expect(limited.points).toEqual(points.slice(0, extra))
    expect(limited.indices).toEqual(indices.slice(0, solid))
  }
})
