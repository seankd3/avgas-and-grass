import * as T from 'three'
import { expect, it } from 'vitest'
import { localPoint, stripDistance, strips } from '../land'
import { turf } from './turf'

it('lays mown grass over a turf strip around the eye, and none off it or from high above', () => {
  const scene = new T.Scene(), sod = turf(scene), root = scene.getObjectByName('turf')!
  const fields = strips.filter(s => s.surface === 'grass')
  expect(fields.length).toBeGreaterThan(0)
  for (const s of fields) {
    const { x, z } = localPoint(s, 3, 40)
    sod.update(new T.Vector3(x, s.y + 1.7, z), fields)
    expect(root.visible).toBe(true)
    let tiles = 0, underfoot = 0, blades = 0
    for (const mesh of root.children as T.Mesh<T.InstancedBufferGeometry>[]) {
      expect(mesh.geometry.getAttribute('normal')).toBeDefined()
      const { geometry } = mesh, place = geometry.getAttribute('place')
      if (!mesh.visible) continue
      blades += geometry.instanceCount * geometry.index!.count / 3
      for (let i = 0; i < geometry.instanceCount; i++) {
        const u = root.position.x + place.getX(i), v = root.position.z + place.getY(i)
        expect(stripDistance(s, u, v)).toBeLessThan(4.7)
        const at = new T.Vector3(place.getX(i), 0, place.getY(i))
        expect(geometry.boundingSphere!.containsPoint(at)).toBe(true)
        tiles++
        if (Math.hypot(u - x, v - z) < 0.75) underfoot++
      }
    }
    expect(underfoot).toBeGreaterThan(0)
    expect(tiles).toBeGreaterThan(900)
    expect(blades).toBeLessThan(1300000)
    const wild = localPoint(s, s.width / 2 + 40, 0)
    sod.update(new T.Vector3(wild.x, s.y + 1.7, wild.z), fields)
    expect(root.visible).toBe(false)
    sod.update(new T.Vector3(x, s.y + 60, z), fields)
    expect(root.visible).toBe(false)
  }
})
