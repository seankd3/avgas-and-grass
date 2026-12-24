import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { rooms } from './rooms'
import { compile, hasCompiler, programOf, scalars } from './shaderTest'
import { type Amounts, curvature, dress, layers, rankedNoise, rustOver, unworn, WEAR_M, weathered } from './wear'

const glsl = scalars(layers)
const some: Amounts = { wear: 0.4, grime: 0.4, dust: 0, rust: rustOver(0.2), metal: true }

/** Signed distance to the nearest sharp side at a point of the surface, as the shader interpolates it. */
function sideAt(g: T.BufferGeometry, p: T.Vector3) {
  const at = g.getAttribute('position'), d = g.getAttribute('wearEdge')
  const corner = [0, 1, 2].map(() => new T.Vector3()), w = new T.Vector3()
  for (let t = 0; t < at.count; t += 3) {
    corner.forEach((v, k) => v.fromBufferAttribute(at, t + k))
    const face = new T.Triangle(corner[0], corner[1], corner[2])
    if (face.closestPointToPoint(p, new T.Vector3()).distanceTo(p) > 1e-6 || !face.getBarycoord(p, w)) continue
    const all = [0, 1, 2].map((k) => w.x * d.getComponent(t, k) + w.y * d.getComponent(t + 1, k) + w.z * d.getComponent(t + 2, k))
    return all.reduce((best, x) => (Math.abs(x) < Math.abs(best) ? x : best))
  }
  throw new Error('not on the surface')
}
const bends = (g: T.BufferGeometry) => {
  const s = g.getAttribute('wearShape').array as Uint8Array
  return Array.from({ length: s.length / 4 }, (_, i) => s[4 * i])
}

describe('curvature, against the reference', () => {
  const up = [0, 0, 1]
  it('gives 0.8 for three neighbours each three fifths below the tangent plane', () => {
    const points = [0, 0, 0, 0.004, 0, -0.003, -0.004, 0, -0.003, 0, 0.004, -0.003]
    expect(curvature(points, [...up, ...up, ...up, ...up], 0.02, 0.25)[0]).toBeCloseTo(0.8, 5)
  })
  it('is 0.5 on the flat and for a point alone', () => {
    const flat = [0, 0, 0, 0.01, 0, 0, 0, 0.01, 0, -0.01, 0, 0, 0, -0.01, 0]
    for (const c of curvature(flat, [...up, ...up, ...up, ...up, ...up])) expect(c).toBe(0.5)
    expect(curvature([5, 5, 5], up)[0]).toBe(0.5)
  })
  it('looks along its own sides where fewer than three points are in reach', () => {
    const points = [0, 0, 0, 0.002, 0, 0, 0, 0.003, 0, 0.004, 0, -0.003]
    const normals = [...up, ...up, ...up, ...up], ring = [new Set([3]), new Set<number>(), new Set<number>(), new Set<number>()]
    expect(curvature(points, normals, 0.004, 0.25, ring)[0]).toBeCloseTo(0.8, 5)
    expect(curvature(points, normals, 0.006, 0.25, ring)[0]).toBeCloseTo(0.6, 5)
  })
})

describe('the layers, against the reference', () => {
  it('works out its worked case', () => {
    const C = 0.8, ao = 0.4, W = 0.44, G = 0.5, D = 0.6, R = 0.5, B = 0.4
    const w = glsl.wearMask(C, 0.5, W), g = glsl.grimeMask(C, ao, 0.5, G), d = glsl.dustMask(1, 0.375, D), r = glsl.rustMask(C, w, 0.56, R)
    for (const mask of [w, g, d, r]) expect(mask).toBeCloseTo(0.5, 5)
    const base = [0.2, 0.4, 0.6], under = [0.6, 0.4, 0.2], rusty = [0.21, 0.065, 0.02]
    ;[0.3589375, 0.33809375, 0.331625].forEach((want, i) =>
      expect(glsl.wornColour(base[i], under[i], rusty[i], 0.1, 0.5, w, r, g, d)).toBeCloseTo(want, 5))
    expect(glsl.wornRoughness(0.4, 0.2, w, r, g, d, B, 0.75)).toBeCloseTo(0.8071875, 5)
    expect(glsl.wornMetal(0.2, 1, w, r, g, d)).toBeCloseTo(0.075, 5)
  })
  it('leaves the finish alone with every amount at nothing, whatever the shape and the noise', () => {
    for (const C of [0, 0.5, 1])
      for (const n of [0, 1]) {
        const w = glsl.wearMask(C, n, 0), g = glsl.grimeMask(C, 0, n, 0), d = glsl.dustMask(1, n, 0), r = glsl.rustMask(C, w, n, 0)
        expect([w, g, d, r]).toEqual([0, 0, 0, 0])
        expect(glsl.wornColour(0.37, 1, 1, 1, 1, w, r, g, d)).toBe(0.37)
        expect(glsl.wornRoughness(0.61, 0, w, r, g, d, 0, n)).toBeCloseTo(0.61, 12)
        expect(glsl.wornMetal(0.2, 1, w, r, g, d)).toBe(0.2)
      }
  })
})

describe('a coverage means what it says', () => {
  it('rusts the share of a flat face it is asked for, near and far', () => {
    const noise = rankedNoise()
    for (const area of [0, 0.03, 0.1, 0.25, 0.5, 0.9, 1]) {
      const R = rustOver(area)
      let sum = 0
      for (let i = 2; i < noise.length; i += 4) sum += glsl.rustMask(0.5, 0, noise[i] / 255, R)
      expect(sum / (noise.length / 4)).toBeCloseTo(area, 2)
      if (area >= 0.06 && area <= 0.94) expect(glsl.rustShare(R)).toBeCloseTo(area, 5)
    }
  })
})

describe('sparse parts', () => {
  it('keeps wear to a strip on a face of two triangles, where an average would cover it all', () => {
    const g = dress(new T.BoxGeometry(2, 1, 0.1).toNonIndexed(), some)
    // What the byte alone would say: every corner of the box is as convex as can be.
    expect(new Set(bends(dress(new T.BoxGeometry(0.01, 0.01, 0.01).toNonIndexed(), some)))).toEqual(new Set([255]))
    expect(new Set(bends(g))).toEqual(new Set([128]))
    expect(sideAt(g, new T.Vector3(0.99, 0.1, 0.05))).toBeCloseTo(0.01, 6)
    expect(sideAt(g, new T.Vector3(-0.3, -0.485, 0.05))).toBeCloseTo(0.015, 6)
    // The split across the face is no edge.
    expect(sideAt(g, new T.Vector3(0, 0, 0.05))).toBeCloseTo(0.5, 6)
  })
  it('wears a tube at its cut ends and not along its facets', () => {
    const g = dress(new T.CylinderGeometry(0.05, 0.05, 1, 12).toNonIndexed(), some)
    const p = new T.Vector3().fromBufferAttribute(g.getAttribute('position'), 0).setY(0)
    expect(Math.abs(sideAt(g, p))).toBeGreaterThan(0.4)
    expect(sideAt(g, p.setY(0.49))).toBeCloseTo(0.01, 5)
  })
  it('turns an edge against a part it is fastened to into a joint, and an inside corner into a hollow', () => {
    const g = dress(new T.BoxGeometry(1, 1, 1).toNonIndexed(), some, (v) => v.y < -0.49)
    expect(sideAt(g, new T.Vector3(0.1, -0.48, 0.5))).toBeCloseTo(-0.02, 5)
    expect(sideAt(g, new T.Vector3(0.1, 0.48, 0.5))).toBeCloseTo(0.02, 6)
    const angle = new T.Shape([[0, 0], [1, 0], [1, 0.2], [0.2, 0.2], [0.2, 1], [0, 1]].map(([x, y]) => new T.Vector2(x, y)))
    const bracket = dress(new T.ExtrudeGeometry(angle, { depth: 1, bevelEnabled: false }), some)
    expect(sideAt(bracket, new T.Vector3(0.21, 0.2, 0.5))).toBeCloseTo(-0.01, 5)
    expect(sideAt(bracket, new T.Vector3(0.01, 0, 0.5))).toBeCloseTo(0.01, 5)
  })
  it('reads a finely modelled curve from its corners', () => {
    const fine = new T.SphereGeometry(0.03, 24, 16)
    expect(Math.min(...bends(dress(fine, some)))).toBeGreaterThan(140)
    expect(WEAR_M).toBe(0.02)
  })
})

it('stores nothing for an unworn part that a missing attribute would not also give', () => {
  const by = dress(new T.BoxGeometry().toNonIndexed(), unworn).getAttribute('wearBy').array
  expect([...by.slice(0, 4)]).toEqual([0, 0, 0, 255])
})

it.skipIf(!hasCompiler)('compiles with the room light on the same material, reading its noise once', () => {
  const m = new T.MeshStandardMaterial({ vertexColors: true })
  weathered(m)
  rooms.light(m)
  const { fragmentShader, vertexShader } = programOf(m)
  expect(fragmentShader.match(/\(wearNoise,/g)).toHaveLength(1)
  expect(fragmentShader).toContain('roomLight(roomP')
  expect(compile(vertexShader, 'vert', '#define STANDARD\n#define USE_COLOR')).toBe('')
  expect(compile(fragmentShader, 'frag', '#define STANDARD\n#define USE_COLOR')).toBe('')
})
