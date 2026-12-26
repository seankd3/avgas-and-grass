import * as T from 'three'
import { expect, it } from 'vitest'
import { Plane } from '../flight'
import { group, mat } from '../shapes'
import { compile } from '../sim/parts/compile'
import { skis } from './skis'

it('draws planks that lie on the ground the flight model stands on, and hang toes up in flight', () => {
  const root = group(new T.Scene()), { main, tail, track, clearance } = compile('Skis').gear
  for (const [name, x, y, z] of [['Left axle', -track, main[1], -main[0]], ['Right axle', track, main[1], -main[0]], ['Tail spring', 0, tail[1], -tail[0]]] as const)
    group(root, x, y, z).name = name
  const pose = skis(root, new Proxy({}, { get: () => mat(0x888888) }) as Parameters<typeof skis>[1])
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
  p.ground = false
  pose(p)
  expect(left.rotation.x).toBeGreaterThan(0.05)
  p.skis = false
  pose(p)
  expect(root.getObjectByName('Skis')!.visible).toBe(false)
})
