import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { damageView } from './damage'
import { Plane } from '../flight'
import { intact } from '../sim/damage'

vi.stubGlobal('document', {
  createElement() {
    const canvas = { width: 0, height: 0, getContext: () => ctx }
    const ctx: object = new Proxy({ canvas }, { get: (o, k) => Reflect.get(o, k) ?? (() => ({ addColorStop() {} })) })
    return canvas
  },
})

/** A nose of fine sheet, like the cowl, with the propeller's hub ahead of it. */
function airplane() {
  const root = new T.Group(), body = new T.Group(), hub = new T.Group(), prop = new T.Group()
  prop.name = 'Propeller blades'
  prop.add(new T.Mesh(new T.BoxGeometry(0.1, 1.9, 0.02).toNonIndexed()))
  hub.position.set(0, 0.034, -2.101)
  hub.add(prop)
  const nose = new T.Mesh(new T.SphereGeometry(0.4, 48, 48).toNonIndexed())
  nose.geometry.scale(1, 1, 2).translate(0, -0.1, -1.2)
  body.add(nose)
  root.add(body, hub)
  const view = damageView(root, body, { linen: new T.MeshStandardMaterial() } as never)
  return { view, hub, skin: nose.geometry.getAttribute('position') as T.BufferAttribute }
}
const struck = (depth: number) => ({ at: [1.78, -0.36, 0] as [number, number, number], dir: [-1, 0, 0] as [number, number, number], depth, radius: 0.5 })

it('crumples a crushed nose without shredding it, and carries the propeller back', () => {
  const { view, hub, skin } = airplane()
  const built = Float32Array.from(skin.array), p = new Plane()
  p.damage = intact()
  p.damage.dents.push(struck(0.6))
  view.update(p, 1)
  let most = 0, stretched = 0
  const edge = (from: ArrayLike<number>, i: number, j: number) => Math.hypot(from[i * 3] - from[j * 3], from[i * 3 + 1] - from[j * 3 + 1], from[i * 3 + 2] - from[j * 3 + 2])
  for (let i = 0; i < skin.count; i++) {
    most = Math.max(most, skin.array[i * 3 + 2] - built[i * 3 + 2])
    const j = i % 3 === 2 ? i - 2 : i + 1
    stretched = Math.max(stretched, edge(skin.array, i, j) - edge(built, i, j))
  }
  expect(most).toBeGreaterThan(0.3)
  expect(stretched).toBeLessThan(0.05) // no spike longer than a hand's width out of the sheet
  expect(hub.position.z).toBeGreaterThan(-2.0)
  expect(hub.position.z).toBeLessThan(-1.5)
  // Fixed in the shop, it is as built.
  p.damage = intact()
  view.update(p, 1)
  expect(Float32Array.from(skin.array)).toEqual(built)
  expect(hub.position.z).toBeCloseTo(-2.101, 6)
})

it('ends the same however slowly a dent deepens', () => {
  const shape = (steps: number[]) => {
    const { view, skin } = airplane(), p = new Plane(), dent = struck(0)
    p.damage = intact()
    p.damage.dents.push(dent)
    for (const depth of steps) {
      dent.depth = depth
      view.update(p, 1)
    }
    return skin.array
  }
  const once = shape([0.5]), slowly = shape([0.1, 0.2, 0.35, 0.5])
  for (let i = 0; i < once.length; i++) expect(Math.abs(once[i] - slowly[i])).toBeLessThan(1e-5)
})
