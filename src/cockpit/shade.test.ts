import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { random } from '../land'
import { buildBvh } from '../render/bvh'
import { cabinShade, shadeJob } from './shade'
import { bakeShade, jobKey, RAYS, REACH_M } from './shadeBake'

const flat = (g: T.BufferGeometry) => {
  const { position, normal } = (g.index ? g.toNonIndexed() : g).attributes
  return { position: Float32Array.from(position.array), normal: Float32Array.from(normal.array) }
}
const bake = (g: T.BufferGeometry, casters = flat(g).position) => bakeShade({ casters, ...flat(g) })

it('finds what testing every triangle finds', () => {
  const rng = random(77), n = 600, xyz = new Float32Array(9 * n)
  for (let i = 0; i < n; i++) {
    const at = [0, 1, 2].map(() => 4 * rng() - 2)
    for (let k = 0; k < 9; k++) xyz[9 * i + k] = at[k % 3] + 0.5 * (rng() - 0.5)
  }
  const { trace, nodes } = buildBvh(xyz)
  expect(nodes).toBeGreaterThan(50)
  const ray = new T.Ray(), hit = new T.Vector3(), p = [0, 1, 2].map(() => new T.Vector3())
  let hits = 0
  for (let r = 0; r < 300; r++) {
    ray.origin.set(6 * rng() - 3, 6 * rng() - 3, 6 * rng() - 3)
    ray.direction.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize()
    let best = Infinity
    for (let i = 0; i < n; i++) {
      p.forEach((v, k) => v.fromArray(xyz, 9 * i + 3 * k))
      if (ray.intersectTriangle(p[0], p[1], p[2], false, hit)) best = Math.min(best, hit.distanceTo(ray.origin))
    }
    const { t } = trace(ray.origin.x, ray.origin.y, ray.origin.z, ray.direction.x, ray.direction.y, ray.direction.z, 5)
    if (best < 5) hits++, expect(t).toBeCloseTo(best, 4)
    else expect(t).toBe(Infinity)
  }
  expect(hits).toBeGreaterThan(30)
  expect(buildBvh(new Float32Array(0)).trace(0, 0, 0, 1, 0, 0, 9).t).toBe(Infinity)
  // Every centre in one place leaves nothing to split by.
  expect(buildBvh(Float32Array.from({ length: 900 }, (_, i) => xyz[i % 9])).trace(9, 9, 9, 1, 0, 0, 1).t).toBe(Infinity)
})

describe('the bake', () => {
  it('leaves a ball in the open unshaded, and never goes past fully shut in', () => {
    expect(Math.max(...bake(new T.SphereGeometry(0.1, 20, 12)))).toBe(0)
    const box = new T.BoxGeometry(0.05, 0.05, 0.05).toNonIndexed()
    box.scale(-1, 1, 1)
    box.computeVertexNormals()
    const inside = bake(box)
    expect(Math.min(...inside)).toBeGreaterThan(200)
    expect(Math.max(...inside)).toBeLessThanOrEqual(255)
  })
  it('shades a floor by the foot of a wall, and less further out', () => {
    const wall = flat(new T.PlaneGeometry(4, 0.3).rotateY(Math.PI / 2).translate(0, 0.15, 0)).position
    const floor = new T.PlaneGeometry(0.02, 0.02).rotateX(-Math.PI / 2)
    const at = (x: number) => bake(floor.clone().translate(x, 0, 0), wall)[0]
    expect(at(0.03)).toBeGreaterThan(60)
    expect(at(0.15)).toBeGreaterThan(0)
    expect(at(0.15)).toBeLessThan(at(0.03))
    expect(at(REACH_M + 0.05)).toBe(0)
  })
  it('takes a corner sunk in something from the corners that are not', () => {
    const block = flat(new T.BoxGeometry(0.2, 0.2, 0.2)).position
    const strip = new T.BufferGeometry()
    strip.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0.3, 0, 1, 0.3, 0.1], 3))
    strip.setAttribute('normal', new T.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3))
    expect([...bake(strip, block)]).toEqual([0, 0, 0])
  })
  it('is named by its content', () => {
    const a = { casters: new Float32Array(9), ...flat(new T.PlaneGeometry()) }
    expect(jobKey(a)).toBe(jobKey({ ...a, casters: new Float32Array(9) }))
    expect(jobKey(a)).not.toBe(jobKey({ ...a, normal: a.normal.map((x) => -x) }))
    expect(jobKey(a)).toContain(`${RAYS}-${REACH_M}`)
  })
})

it('takes fixed, opaque parts of the cabin, and gives every mesh the attribute', () => {
  const root = new T.Group(), fixed = new T.Group(), paint = new T.MeshStandardMaterial()
  const mesh = (x: number, m = paint) => new T.Mesh(new T.BoxGeometry(0.1, 0.1, 0.1).toNonIndexed().translate(x, 0.3, 0), m)
  const shelf = mesh(0), wingtip = mesh(5), pane = mesh(0.2, new T.MeshStandardMaterial({ transparent: true })), lever = mesh(0.1)
  fixed.add(shelf, wingtip, pane)
  root.add(fixed, lever)
  const { job, targets } = shadeJob(fixed)
  expect(targets.map((t) => t.mesh)).toEqual([shelf])
  expect(job.position.length).toBe(3 * 36)
  cabinShade(root, fixed, () => {})
  for (const m of [shelf, wingtip, pane, lever]) {
    const shade = m.geometry.getAttribute('shade')
    expect([shade.count, shade.itemSize, shade.normalized]).toEqual([36, 1, true])
    expect(Math.max(...shade.array)).toBe(0)
  }
})
