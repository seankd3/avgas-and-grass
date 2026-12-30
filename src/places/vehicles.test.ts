import * as T from 'three'
import { expect, it } from 'vitest'
import { random, strips } from '../land'
import { gableEnd } from './cladding'
import { belt, block, loft, plate, rounded, stone, vessel, type Spot } from './loft'
import { dozer, pickup, runabout, wreck } from './vehicles'
import { Yard } from './yard'

/** Volume held by a closed mesh: negative when it is inside out. */
function volume(geo: T.BufferGeometry) {
  const { position } = geo.attributes, [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  let sum = 0
  for (let i = 0; i < geo.index!.count; i += 3) {
    a.fromBufferAttribute(position, geo.index!.getX(i))
    b.fromBufferAttribute(position, geo.index!.getX(i + 1))
    c.fromBufferAttribute(position, geo.index!.getX(i + 2))
    sum += a.dot(b.cross(c)) / 6
  }
  return sum
}

it('closes bent and moulded shapes the right way out', () => {
  const tube = (r: number) => [0, 1, 2].map(x => rounded(2 * r, 2 * r, r, 8).map(([z, y]): Spot => [x, y, z]))
  expect(volume(loft(tube(0.5)))).toBeCloseTo(Math.PI / 2, 1)
  expect(volume(loft(tube(0.5).reverse()))).toBeCloseTo(Math.PI / 2, 1)
  expect(volume(block(2, 1, 0.5, 0.05))).toBeCloseTo(1, 1)
  for (const outline of [[[0, 0], [2, 0], [2, 1], [0, 1]], [[0, 1], [2, 1], [2, 0], [0, 0]]] as [number, number][][])
    expect(volume(plate(outline, 0.1))).toBeCloseTo(0.2, 5)
  expect(volume(vessel(1, 5))).toBeGreaterThan(13)
  expect(volume(stone(random(3)))).toBeGreaterThan(0.1)
})

it('pulls a belt round its wheels with every shoe the same way apart', () => {
  const line = belt([{ x: 0, y: 0, r: 1 }, { x: 4, y: 0, r: 1 }], 50)
  const gaps = line.map((p, i) => Math.hypot(p.x - line[(i + 1) % 50].x, p.y - line[(i + 1) % 50].y))
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.02)
  expect(gaps.reduce((s, d) => s + d)).toBeCloseTo(8 + 2 * Math.PI, 1)
})

it('runs gable boards level, course above course', () => {
  let geo!: T.BufferGeometry
  gableEnd({ shape: (_: number, g: T.BufferGeometry) => (geo = g, new T.Object3D()) } as never, 0, 0, 0, 1, 23, 4.83, 0, 0)
  const { position: p, uv } = geo.attributes
  for (let i = 0; i < geo.index!.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => geo.index!.getX(i + k))
    for (const [j, k] of [[a, b], [b, c], [c, a]])
      expect(uv.getY(k) - uv.getY(j)).toBeCloseTo((p.getY(k) - p.getY(j)) / 2.85, 5)
  }
  geo.computeBoundingBox()
  expect(geo.boundingBox!.max.y).toBeCloseTo(4.83, 5)
})

it('stands every machine on the ground with finite, lit surfaces', () => {
  const stands: [string, (shell: Yard, near: Yard) => void][] = [
    ['pickup', (s, n) => pickup(s, n, 0, 0)], ['old pickup', (s, n) => pickup(s, n, 0, 0, true)], ['dozer', (s, n) => dozer(s, n, 0, 0)],
    ['snowmachine', (s, n) => runabout(n, 0, 0, true, false, s)], ['broken snowmachine', (s, n) => runabout(n, 0, 0, true, true, s)],
    ['four-wheeler', (s, n) => runabout(n, 0, 0, false, false, s)], ['wreck', s => wreck(s, 0, 0)],
  ]
  for (const [name, make] of stands) {
    const shell = new Yard(strips[0], []), near = new Yard(strips[0], []), root = new T.Group(), m = new T.MeshBasicMaterial()
    make(shell, near)
    shell.bake(root, m, m, true)
    near.bake(root, m, m, false)
    const box = new T.Box3().setFromObject(root)
    expect(box.min.y, name).toBeGreaterThan(-0.2)
    expect(box.min.y, name).toBeLessThan(0.1)
    for (const mesh of root.children as T.Mesh[]) {
      for (const key of ['position', 'normal', 'uv']) expect(mesh.geometry.attributes[key].array.every(Number.isFinite), name + key).toBe(true)
      mesh.geometry.dispose()
    }
  }
})
