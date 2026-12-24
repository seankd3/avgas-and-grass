import * as T from 'three'
import { expect, it } from 'vitest'
import { bearings, girths, heights, obliqueCamera, obliqueCells, obliqueHeight, obliqueView, obliqueViews, obliqueWidth } from './oblique'

// The shader's weights, run as they stand.
const body = obliqueViews.match(/vec3 triangleWeights\(vec2 f\) \{([^}]+)\}/)![1]
const weights = new Function('f', 'const vec3=(...v)=>v;' + body) as (f: { x: number; y: number }) => number[]

it('gives every photograph its own cell with room for the coarsest mip', () => {
  const cells = obliqueCells(16)
  expect(cells).toHaveLength(16 * bearings * heights.length)
  const seen = new Set<string>()
  for (const { rect: [x, y, w, h] } of cells) {
    seen.add(x + ',' + y)
    // One texel at mip 3 on each side, on both quality levels.
    expect([(x - 8) % 64, (y - 8) % 96]).toEqual([0, 0])
    expect(x + w + 8).toBeLessThanOrEqual(obliqueWidth)
    expect(y + h + 8).toBeLessThanOrEqual(obliqueHeight)
  }
  expect(seen.size).toBe(cells.length)
})

it('blends the three nearest views without a step', () => {
  const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 10))
  // The reference case: upper triangle, 0.3, 0.3 and 0.4.
  near(weights({ x: 0.7, y: 0.6 }), [0.3, 0.3, 0.4])
  near(weights({ x: 0, y: 0 }), [1, 0, 0])
  near(weights({ x: 1, y: 1 }), [1, 0, 0])
  for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) {
    const w = weights({ x: i / 20, y: j / 20 })
    expect(Math.min(...w)).toBeGreaterThanOrEqual(-1e-12)
    expect(w[0] + w[1] + w[2]).toBeCloseTo(1, 12)
  }
  // On the shared edge the far corner of either triangle carries nothing.
  for (const x of [0.1, 0.5, 0.9]) {
    const [corner, along, up] = weights({ x, y: 1 - x })
    const [far, up2, along2] = weights({ x: x + 1e-9, y: 1 - x + 1e-9 })
    expect(corner).toBeCloseTo(0, 6)
    expect(far).toBeCloseTo(0, 6)
    expect(along).toBeCloseTo(along2, 6)
    expect(up).toBeCloseTo(up2, 6)
  }
})

it('frames the whole tree from every bearing and height', () => {
  let widest = 0
  const p = new T.Vector3()
  for (const cell of obliqueCells(16)) {
    const camera = obliqueCamera(cell), girth = girths[cell.id]
    const d = obliqueView(cell.bearing, cell.height)
    expect(d.length()).toBeCloseTo(1, 12)
    expect(camera.getWorldDirection(new T.Vector3()).dot(d)).toBeCloseTo(-1, 6)
    for (let k = 0; k < 12; k++) for (const y of [0, 0.5, 1]) {
      const a = k * Math.PI / 6
      p.set(Math.cos(a) * girth / 2, y, Math.sin(a) * girth / 2).project(camera)
      widest = Math.max(widest, Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))
    }
  }
  expect(widest).toBeLessThan(1)
  // And wastes little of the cell on sky.
  expect(widest).toBeGreaterThan(0.9)
})

it('shows the trunk from tip to foot in the same place in neighbouring views', () => {
  // The shader's projection, for an eye at 14 degrees off either photograph.
  const seen = (bearing: number, height: number, eye: T.Vector3, at: T.Vector3, upright: boolean) => {
    const d = obliqueView(bearing, height), level = new T.Vector3(eye.x, 0, eye.z)
    const plane = upright ? level : d
    const p = at.clone().addScaledVector(eye, -at.dot(plane) / eye.dot(plane))
    const right = new T.Vector3(0, 1, 0).cross(d).normalize()
    return new T.Vector2(p.dot(right), p.dot(d.cross(right)))
  }
  const eye = new T.Vector3(0.2, Math.sin(0.5), Math.cos(0.5)).normalize()
  let upright = 0, middle = 0
  for (const y of [-0.5, 0.5]) for (const [bearing, height] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const point = new T.Vector3(0, y, 0)
    // Where that end of the trunk lands on the card, and where it was photographed.
    const card = point.clone().addScaledVector(eye, -point.dot(eye))
    const d = obliqueView(bearing, height), right = new T.Vector3(0, 1, 0).cross(d).normalize()
    const photo = new T.Vector2(point.dot(right), point.dot(d.clone().cross(right)))
    upright = Math.max(upright, seen(bearing, height, eye, card, true).distanceTo(photo))
    middle = Math.max(middle, seen(bearing, height, eye, card, false).distanceTo(photo))
  }
  expect(upright).toBeLessThan(1e-9)
  // The plane through the middle was off by a visible share of the height.
  expect(middle).toBeGreaterThan(0.03)
})
