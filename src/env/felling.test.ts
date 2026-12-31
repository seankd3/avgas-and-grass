import * as T from 'three'
import { expect, it } from 'vitest'
import { approachGap, bank, stripDistance, strips } from '../land'
import { felling } from './felling'

it('leaves stumps and slash by the edge of a homestead clearing, off the strip and out of the water', () => {
  const scene = new T.Scene(), update = felling(scene), s = strips.find(s => s.type === 'homestead')!
  const eye = new T.Vector3(s.x, s.y + 2, s.z)
  for (let i = 0; i < 100; i++) update(eye)
  const [stumps, slash] = ['stumps', 'slash'].map(name => scene.getObjectByName(name) as T.InstancedMesh)
  expect(stumps.count).toBeGreaterThan(40)
  expect(slash.count).toBeGreaterThan(40)
  const m = new T.Matrix4(), at = new T.Vector3()
  for (const mesh of [stumps, slash]) for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m)
    at.setFromMatrixPosition(m)
    expect(stripDistance(s, at.x, at.z)).toBeGreaterThan(8)
    if (mesh === stumps) {
      expect(approachGap(at.x, at.z)).toBeLessThan(3)
      expect(bank(at.x, at.z)).toBeGreaterThan(8)
    }
  }
  // Solid from outside, not a view of the far inside wall.
  const [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  for (const { geometry } of [stumps, slash]) {
    const p = geometry.getAttribute('position'), index = geometry.index!
    let volume = 0
    for (let i = 0; i < index.count; i += 3) {
      const [u, v, w] = [a, b, c].map((q, k) => q.fromBufferAttribute(p, index.getX(i + k)))
      volume += u.dot(v.clone().cross(w))
    }
    expect(volume).toBeGreaterThan(0)
  }
  update(new T.Vector3(s.x + 5000, s.y, s.z))
  expect(stumps.visible || slash.visible).toBe(false)
})
