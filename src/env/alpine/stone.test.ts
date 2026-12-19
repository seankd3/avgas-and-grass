import * as T from 'three'
import { expect, it } from 'vitest'
import { random } from '../../land'
import { block, type Stone } from './stone'
import { bedStone, tone } from './talus'

const forms = [
  // Span, previous vertex and triangle limits, draws from the placement stream.
  ['cobble', .13, 31, 18, 4], ['cobble', .84, 41, 24, 4],
  ['slab', .47, 42, 18, 13], ['shingle', .47, 42, 18, 13], ['wedge', 1.5, 42, 18, 13],
  ['chip', .32, 28, 12, 11], ['boulder', .96, 42, 18, 13],
  ['boulder', 2.1, 66, 30, 19], ['rib', 12, 99, 45, 23],
] as const

function model(kind: Stone, span: number, seed: number) {
  const x = -540 + 2.37 * seed, z = -1120 + 0.53 * seed
  const rng = random(seed)
  const points: T.Vector3[] = [], indices: number[] = []
  const uv = new Set<string>()
  let draws = 0
  const sides = block({
    color: new T.Color(), indices,
    vertex(px, py, pz, _value, u, v) {
      uv.add(`${u},${v}`)
      return points.push(new T.Vector3(Math.fround(px) - x, Math.fround(py), Math.fround(pz) - z)) - 1
    },
  }, () => { draws++; return rng() }, x, z, () => 0, kind, span, seed * .43, [.14, .12, .11])
  return { points, indices, sides, draws, uv }
}

it.each(forms)('winds the %s at %d m outwards without spending extra triangles or placement draws',
  (kind, span, vertices, triangles, draws) => {
    for (let seed = 1; seed <= 32; seed++) {
      const m = model(kind, span, seed)
      expect(m.sides).toBeGreaterThan(0)
      expect(m.points.length).toBeLessThanOrEqual(vertices)
      expect(m.indices.length / 3).toBeLessThanOrEqual(triangles)
      expect(m.draws).toBe(draws)
      expect(m.uv).toEqual(new Set([`-1,${kind === 'cobble' ? -span : span}`]))
      for (let i = 0; i < m.indices.length; i += 3) {
        const [a, b, c] = m.indices.slice(i, i + 3).map(j => m.points[j])
        const normal = b.clone().sub(a).cross(c.clone().sub(a))
        if (normal.dot(a) <= 0) throw Error(`inward ${kind} triangle ${i / 3}, seed ${seed}`)
      }
    }
  })

it('varies the crest between neighbouring cobbles and keeps their contact patches buried', () => {
  let left = 0, right = 0
  for (let seed = 1; seed <= 32; seed++) {
    const { points, sides } = model('cobble', .4, seed)
    if (points[0].x < -.01) left++
    if (points[0].x > .01) right++
    for (let i = points.length - 4 * sides; i < points.length; i += 4) {
      expect(Math.max(points[i].y, points[i + 1].y)).toBeLessThan(-.05)
      expect(Math.min(points[i + 2].y, points[i + 3].y)).toBeGreaterThan(0)
    }
  }
  expect(Math.min(left, right)).toBeGreaterThan(3)
})

it('breaks up the slab-length bevel on large erratics and staggers the shoulders around the foot', () => {
  const span = 2.18
  let longest = 0, leastTurn = 1
  for (let seed = 1; seed <= 128; seed++) {
    const { points, indices, sides } = model('boulder', span, seed)
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = points[indices[i + j]], b = points[indices[i + (j + 1) % 3]]
        if (a.y > 0 && b.y > 0) longest = Math.max(longest, a.distanceTo(b))
      }
    }
    for (let i = points.length - 4 * sides; i < points.length; i += 4) {
      const foot = points[i + 1], shoulder = points[i + 2]
      const area = foot.x * shoulder.z - foot.z * shoulder.x
      const radii = Math.hypot(foot.x, foot.z) * Math.hypot(shoulder.x, shoulder.z)
      leastTurn = Math.min(leastTurn, area / radii)
    }
  }
  expect(longest).toBeLessThan(.67 * span)
  expect(leastTurn).toBeGreaterThan(.18)
})

it('mixes dark slate, iron-stained pieces and pale stone on the same river bar', () => {
  const rng = random(7)
  const samples = Array.from({ length: 128 }, () => tone(346, -139, .5, .7, rng))
  expect(samples.some(([r, , b]) => b > r)).toBe(true)
  expect(samples.some(([r, , b]) => r > 1.5 * b)).toBe(true)
  expect(samples.some(([, g]) => g > .24)).toBe(true)
  expect(samples.some(([, g]) => g < .06)).toBe(true)
})

it('lays river shingle against the inclined bed while retaining a thin exposed cap', () => {
  const x = -540, z = -1120
  const bed = (u: number, v: number) => 2 + .34 * (u - x) - .21 * (v - z)
  const elevation: number[] = []
  const sides = bedStone({
    color: new T.Color(), indices: [],
    vertex(u, y, v) { return elevation.push(y - bed(u, v)) - 1 },
  }, random(49), x, z, .23, 'slab', 1.7, bed)
  expect(sides).toBe(6)
  const top = elevation.slice(0, -4 * sides)
  expect(Math.min(...top)).toBeGreaterThan(0)
  expect(Math.max(...top)).toBeLessThan(.12)
  for (let i = top.length; i < elevation.length; i += 4) {
    expect(Math.max(elevation[i], elevation[i + 1])).toBeLessThan(-.05)
  }
})

it('emits smooth unit ellipsoidal normals on large rounded cobbles and outward-wound mid-shoulder rings', () => {
  const x = -540, z = -1120, span = 1.15
  const points: T.Vector3[] = [], normals: T.Vector3[] = [], indices: number[] = []
  const sides = block({
    color: new T.Color(), indices,
    vertex(px, py, pz, _value, _u, _v, nx = 0, ny = 1, nz = 0) {
      normals.push(new T.Vector3(nx, ny, nz))
      return points.push(new T.Vector3(Math.fround(px) - x, Math.fround(py), Math.fround(pz) - z)) - 1
    },
  }, random(11), x, z, () => 0, 'cobble', span, .4, [.14, .12, .11])
  expect(sides).toBe(10)
  expect(points.length).toBe(1 + 6 * sides)
  expect(indices.length / 3).toBe(5 * sides)
  for (const n of normals) expect(n.length()).toBeCloseTo(1, 4)
  // Apex normal points mostly upward; rim normals tilt smoothly outward.
  expect(normals[0].y).toBeGreaterThan(.95)
  for (let k = 1; k <= sides; k++) expect(normals[k].y).toBeLessThan(normals[0].y)
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3).map(j => points[j])
    expect(b.clone().sub(a).cross(c.clone().sub(a)).dot(a)).toBeGreaterThan(0)
  }
})
