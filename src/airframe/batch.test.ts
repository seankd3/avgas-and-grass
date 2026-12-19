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

it('shares static colour geometry but leaves depth proxies and deforming rubber in place', () => {
  const root = new T.Group(),
    fixed = group(root),
    pivot = group(root)
  const paint = new T.MeshStandardMaterial()
  const stationary = box(fixed, paint, 2, 0, 0, 1, 1, 1)
  const moving = box(pivot, paint, 0, 0, 0, 1, 1, 1)
  stationary.castShadow = moving.castShadow = false
  const proxy = box(fixed, paint, 0, 0, 0, 1, 1, 1)
  proxy.layers.set(2)
  proxy.castShadow = false
  const tire = box(pivot, paint, 0, 0, 0, 1, 1, 1)
  tire.castShadow = false
  ;(tire.geometry.attributes.position as T.BufferAttribute).setUsage(T.DynamicDrawUsage)
  const update = batchMovingParts(root, fixed)
  pivot.position.z = 1
  update()
  expect(proxy.parent).toBe(fixed)
  expect(tire.parent).toBe(pivot)
  const batch = root.children.find((o) => o instanceof T.BatchedMesh)!
  expect(batch.instanceCount).toBe(2)
  expect(batch.getMatrixAt(0, new T.Matrix4()).elements[12]).toBe(2)
  expect(batch.getMatrixAt(1, new T.Matrix4()).elements[14]).toBe(1)
})

it('combines mixed paint while only the moving caster enters the shadow layer', () => {
  const root = new T.Group(),
    body = group(root),
    pivot = group(root)
  const paint = new T.MeshStandardMaterial()
  box(body, paint, 0, 0, 0, 1, 1, 1).castShadow = false
  box(pivot, paint, 0, 0, 0, 1, 1, 1)
  const update = batchMovingParts(root, body)
  const batches = root.children.filter((o) => o instanceof T.BatchedMesh)
  const colour = batches.find((o) => o.layers.isEnabled(0))!
  const depth = batches.find((o) => o.layers.isEnabled(2))!
  expect(colour.castShadow).toBe(false)
  expect(colour.instanceCount).toBe(2)
  expect(depth.castShadow).toBe(true)
  expect(depth.instanceCount).toBe(1)
  expect(Object.keys(depth.geometry.attributes)).toEqual(['position'])
  pivot.rotation.x = 0.21
  update()
  expect(depth.getMatrixAt(0, new T.Matrix4())).toEqual(colour.getMatrixAt(1, new T.Matrix4()))
  pivot.visible = false
  update()
  expect(depth.getVisibleAt(0)).toBe(false)
  expect(colour.getVisibleAt(1)).toBe(false)
  expect(colour.getVisibleAt(0)).toBe(true)
})

it('skips cockpit-interior batch updates while outside after the initial pose', () => {
  const root = new T.Group(),
    body = group(root),
    exterior = group(root),
    interior = group(root)
  interior.userData.interior = true
  const paint = new T.MeshStandardMaterial()
  box(exterior, paint, 0, 0, 0, 1, 1, 1).castShadow = false
  box(interior, paint, 0, 0, 0, 1, 1, 1).castShadow = false
  const update = batchMovingParts(root, body)
  const batch = root.children.find((o) => o instanceof T.BatchedMesh)!
  update(false)
  exterior.position.x = 2
  interior.position.x = 3
  update(false)
  expect(batch.getMatrixAt(0, new T.Matrix4()).elements[12]).toBe(2)
  expect(batch.getMatrixAt(1, new T.Matrix4()).elements[12]).toBe(0)
  update(true)
  expect(batch.getMatrixAt(1, new T.Matrix4()).elements[12]).toBe(3)
})

it('disposes BatchedMesh once without throwing when released like hot-swap', async () => {
  const root = new T.Group(),
    body = group(root),
    pivot = group(root)
  const paint = new T.MeshStandardMaterial()
  box(body, paint, 0, 0, 0, 1, 1, 1).castShadow = false
  box(pivot, paint, 1, 0, 0, 1, 1, 1)
  box(pivot, paint, 2, 0, 0, 1, 1, 1)
  batchMovingParts(root, body)
  const batches = root.children.filter((o) => o instanceof T.BatchedMesh)
  expect(batches.length).toBeGreaterThan(0)
  for (const batch of batches) batch.dispose()
  await Promise.resolve()
})

it('culls offscreen colour instances per view and refreshes bounds after reshaping', () => {
  const root = new T.Group(), body = group(root)
  const paint = new T.MeshStandardMaterial()
  const first = box(root, paint, 0, 0, -2, 1, 1, 1)
  const second = box(root, paint, 0, 0, 2, 1, 1, 1)
  first.geometry = first.geometry.toNonIndexed()
  const update = batchMovingParts(root, body)
  update()
  const batch = root.children.find(o => o instanceof T.BatchedMesh)!
  expect(batch.perObjectFrustumCulled).toBe(true)
  const sphere = new T.Sphere()
  batch.getBoundingSphereAt(batch.getGeometryIdAt(0), sphere)
  first.geometry.translate(3, 0, 0)
  update.reshape(first)
  batch.getBoundingSphereAt(batch.getGeometryIdAt(0), sphere)
  expect(sphere.center.x).toBeCloseTo(3)
  // View culling must leave the other side available for shadows and picking.
  expect(batch.getVisibleAt(1)).toBe(second.visible)
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, 0, 1))
  expect(ray.intersectObject(batch)[0].batchId).toBe(1)
})
