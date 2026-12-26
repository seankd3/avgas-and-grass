import * as T from 'three'
import { expect, it } from 'vitest'
import { Plane } from '../flight'
import { group } from '../shapes'
import { compile } from '../sim/parts/compile'
import { skis } from './skis'

it('draws planks that lie on the ground the flight model stands on, and hang toes up in flight', () => {
  const root = group(new T.Scene()), { main, tail, track, clearance } = compile('Skis').gear
  for (const [name, x, y, z] of [['Left axle', -track, main[1], -main[0]], ['Right axle', track, main[1], -main[0]], ['Tail spring', 0, tail[1], -tail[0]]] as const)
    group(root, x, y, z).name = name
  const paint: Record<string, T.Material> = {}
  const pose = skis(root, new Proxy({}, { get: (_, k: string) => (paint[k] ??= new T.MeshStandardMaterial()) }) as Parameters<typeof skis>[1])
  const p = new Plane()
  p.skis = true
  p.place(p.x, p.z, p.heading)
  root.position.set(p.x, p.y, p.z)
  root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
  pose(p)
  const [left] = root.getObjectByName('Skis')!.children
  const box = () => {
    root.updateMatrixWorld(true)
    const b = new T.Box3().setFromObject(left, true)
    return { low: b.min.y - (p.y - clearance), high: b.max.y - b.min.y }
  }
  const down = box()
  expect(Math.abs(down.low)).toBeLessThan(0.04)
  left.traverse((o) => o instanceof T.Mesh && expect([...o.geometry.attributes.position.array].every(Number.isFinite)).toBe(true))
  // Flat along the ground, whatever the airplane's stance.
  expect(Math.abs(left.rotation.x + p.pitch)).toBeLessThan(0.03)
  // Every face looks outward: from under it a runner and the metal bottom, from over it a rib and the
  // deck, from behind it the heel.
  const ray = new T.Raycaster(), into = left.matrixWorld
  const sees = (from: [number, number, number], dir: [number, number, number]) => {
    ray.set(new T.Vector3(...from).applyMatrix4(into), new T.Vector3(...dir).transformDirection(into))
    const [hit] = ray.intersectObject(left)
    const at = left.worldToLocal(hit.point.clone())
    return { at, paint: Object.keys(paint).find((k) => paint[k] === (hit.object as T.Mesh).material) }
  }
  const w = 12 * 0.0254, h = 10 * 0.0254
  for (const [x, dy, y, seen] of [[0, 1, -h - 0.007, 'rim'], [0.15, 1, -h, 'metal'], [-0.15, 1, -h, 'metal'], [0.24, -1, -h + 0.027, 'yellow'], [0.36, -1, -h + 0.012, 'yellow']] as const) {
    const { at, paint } = sees([x * w, -h - dy * 0.5, 0.45], [0, dy, 0])
    expect(at.y, `${x} ${dy}`).toBeCloseTo(y, 3)
    expect(paint).toBe(seen)
  }
  expect(sees([0.15 * w, -h + 0.008, 2], [0, 0, -1]).at.z).toBeCloseTo((66 - 36) * 0.0254, 2)
  p.ground = false
  pose(p)
  expect(left.rotation.x).toBeGreaterThan(0.05)
  p.skis = false
  pose(p)
  expect(root.getObjectByName('Skis')!.visible).toBe(false)
})
