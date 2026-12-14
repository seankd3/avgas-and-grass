import { expect, it } from 'vitest'
import * as T from 'three'
import { box, group } from '../shapes'
import { batchMovingParts } from './batch'

it('shares paint across moving parts without losing pivots, visibility or selection shells', () => {
  const root = new T.Group()
  root.position.set(30, 150, -220)
  const body = group(root)
  const paint = new T.MeshStandardMaterial()
  const fixed = box(body, paint, 0, 0, 0, 1, 1, 1)
  const hinge = group(root, 2, 1, 0)
  const frame = group(hinge, 0, 0, 1)
  const first = box(frame, paint, 0, 0, 0, 1, 1, 1)
  const second = box(root, paint, 0, 0, 0, 1, 1, 1)
  const outline = group(frame)
  outline.visible = false
  const glow = new T.Mesh(first.geometry, paint)
  outline.add(glow)
  const update = batchMovingParts(root, body)
  const batch = root.children.find((o) => o instanceof T.BatchedMesh)!
  expect(batch.instanceCount).toBe(2)
  expect(fixed.parent).toBe(body)
  expect(glow.parent).toBe(outline)
  hinge.rotation.y = Math.PI / 2
  first.position.z = 1
  second.visible = false
  update()
  const matrix = batch.getMatrixAt(0, new T.Matrix4())
  const center = new T.Vector3().setFromMatrixPosition(matrix)
  expect(center.distanceTo(new T.Vector3(4, 1, 0))).toBeLessThan(1e-6)
  expect(batch.getVisibleAt(1)).toBe(false)
  frame.visible = false
  second.visible = true
  update()
  expect(batch.getVisibleAt(0)).toBe(false)
  expect(batch.getVisibleAt(1)).toBe(true)
})
