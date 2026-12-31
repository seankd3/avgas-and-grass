import * as T from 'three'
import { expect, it } from 'vitest'
import { catalog } from './catalog'
import { crate, itemModel, jerrycan, planks, revolver, shotgun, shovel, snowshoes, toolbox, type Materials } from './models'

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
    ['shovel', shovel, 3, 3],
    ['snowshoes', (m: Materials) => ({ root: snowshoes(m) }), 4, 4],
    ['planks', (m: Materials) => ({ root: planks(m) }), 2, 2],
  ] as const) {
    const held = budget(build(m).root)
    const dropped = budget(itemModel(kind, m))
    expect(dropped.triangles, kind).toBe(held.triangles)
    expect(held.draws, kind).toBeLessThanOrEqual(heldLimit)
    expect(dropped.draws, kind).toBeLessThanOrEqual(droppedLimit)
  }
})

it('fits the snow and mud gear inside the boxes it is stowed and dropped by', () => {
  const m = palette()
  for (const kind of ['shovel', 'snowshoes', 'planks'] as const) {
    const size = new T.Box3().setFromObject(itemModel(kind, m, 1)).getSize(new T.Vector3()), { half } = catalog[kind]
    size.toArray().forEach((v, i) => {
      expect(v, kind + i).toBeLessThan(2 * half[i] + 0.012)
      expect(v, kind + i).toBeGreaterThan(1.4 * half[i])
    })
  }
})

it('lets snow lie on what is put down outdoors and not on what is in the hands', () => {
  const m = palette(), snowed = (root: T.Object3D) => {
    const found = new Set<boolean>()
    root.traverse((o) => { if (o instanceof T.Mesh) found.add(!!(o.material as T.Material).userData.snowCap) })
    return [...found]
  }
  for (const kind of ['toolbox', 'planks', 'shotgun'] as const) expect(snowed(itemModel(kind, m)), kind).toEqual([true])
  expect(snowed(toolbox(m).root)).toEqual([false])
})
