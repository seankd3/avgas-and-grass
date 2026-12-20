import * as T from 'three'
import { expect, it } from 'vitest'
import { crate, itemModel, jerrycan, revolver, shotgun, tarp, toolbox, type Materials } from './models'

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

it('keeps the woven groundsheet in one draw, inside the kit footprint and clear of the gravel', () => {
  const m = palette()
  const sheet = tarp(m)
  expect(sheet.material).toBe(m.fabric)
  expect(sheet.receiveShadow).toBe(true)
  expect(sheet.castShadow).toBe(false)
  expect(sheet.children).toHaveLength(0)
  const g = sheet.geometry, { position, color, uv } = g.attributes
  expect(g.groups).toHaveLength(0)
  expect(color.count).toBe(position.count)
  expect(uv.count).toBe(position.count)
  const faces = g.index!.array
  expect(faces.length / 3).toBeLessThanOrEqual(988)
  g.computeBoundingBox()
  expect(new T.Box3(new T.Vector3(-1.3, 0.012, -0.95), new T.Vector3(1.3, 0.022, 0.95))
    .containsBox(g.boundingBox!)).toBe(true)
  // No flipped or collapsed triangles where the eyelets meet the hem.
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3()
  let area = 0, smallest = Infinity
  for (let i = 0; i < faces.length; i += 3) {
    a.fromBufferAttribute(position, faces[i])
    b.fromBufferAttribute(position, faces[i + 1])
    c.fromBufferAttribute(position, faces[i + 2])
    const patch = b.sub(a).cross(c.sub(a)).y / 2
    smallest = Math.min(smallest, patch)
    area += patch
  }
  expect(smallest).toBeGreaterThan(0)
  expect(area).toBeGreaterThan(2.6 * 1.9 * 0.95)
})
