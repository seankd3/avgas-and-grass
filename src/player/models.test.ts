import * as T from 'three'
import { expect, it } from 'vitest'
import { crate, itemModel, jerrycan, revolver, shotgun, toolbox, type Materials } from './models'

// Distinct materials matter here. A single stand-in hides failures when an
// animated mesh and a painted group share a material but differ in attributes.
function palette() {
  const paints = new Map<PropertyKey, T.Material>()
  return new Proxy({} as Materials, {
    get(_, key) {
      if (!paints.has(key)) paints.set(key, new T.MeshStandardMaterial())
      return paints.get(key)
    },
  })
}

function budget(root: T.Group) {
  let draws = 0,
    triangles = 0
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const g = o.geometry
    draws++
    triangles += (g.index?.count ?? g.attributes.position.count) / 3
    expect(g.attributes.uv.count).toBe(g.attributes.position.count)
  })
  return { draws, triangles }
}

it('retains every triangle when dropping the held model without exceeding its draw budget', () => {
  const m = palette()
  for (const [kind, build, heldLimit, droppedLimit] of [
    ['shotgun', shotgun, 26, 9],
    ['revolver', revolver, 31, 7],
    ['jerrycan', jerrycan, 2, 2],
    ['toolbox', toolbox, 3, 3],
    ['crate', crate, 3, 3],
  ] as const) {
    const held = budget(build(m).root)
    const dropped = budget(itemModel(kind, m))
    expect(dropped.triangles, kind).toBe(held.triangles)
    expect(held.draws, kind).toBeLessThanOrEqual(heldLimit)
    expect(dropped.draws, kind).toBeLessThanOrEqual(droppedLimit)
  }
})
