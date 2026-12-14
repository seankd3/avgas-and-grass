import * as T from 'three'
import { expect, it } from 'vitest'
import { threePoint } from '../sim/gear'
import { box, group } from '../shapes'
import type { Finishes } from '../cockpit/materials'
import { contactPatch } from './contact'
import { clamshell, hangDoors, jamb } from './door'
import { feather, tailSection } from './tail'

it('keeps the hinge slots open and wraps the moving balances around the fixed tips', () => {
  for (const x of [0.11, 0.42, 0.86, 1.12, 1.325])
    expect(tailSection('elevator', x).nose - tailSection('stabilizer', x).end).toBeCloseTo(0.024)
  for (const y of [0.16, 0.57, 0.91])
    expect(tailSection('rudder', y).nose - tailSection('fin', y).end).toBeCloseTo(0.024)
  expect(tailSection('elevator', 1.35).nose).toBeLessThan(3.7)
  expect(tailSection('rudder', 0.954).nose).toBeLessThan(3.85)
  const parent = new T.Group()
  const skin = feather(parent, new T.MeshStandardMaterial(), 'stabilizer')
  const { uv, position } = skin.attributes
  const crown = (u: number) => {
    let highest = 0
    for (let i = 0; i < uv.count; i++)
      if (uv.getX(i) === u) highest = Math.max(highest, position.getY(i))
    return highest
  }
  expect(crown(2.5)).toBeGreaterThan(0.15)
  expect(crown(2.5)).toBeLessThan(Math.min(crown(2), crown(3)))
})

it('flattens the loaded shoulder in the ground plane and restores the original unloaded mesh', () => {
  const geometry = new T.SphereGeometry(0.48, 32, 24).rotateX(-threePoint)
  const position = geometry.attributes.position
  const rest = position.array.slice()
  const patch = contactPatch(geometry, 0.48)
  patch(1)
  const point = new T.Vector3()
  let grounded = 0
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyAxisAngle(new T.Vector3(1, 0, 0), threePoint)
    expect(point.y).toBeGreaterThanOrEqual(-0.480001)
    if (point.y < -0.47999 && Math.abs(point.x) > 0.03) grounded++
  }
  expect(grounded).toBeGreaterThan(0)
  patch(0)
  expect(position.array).toEqual(rest)
})

it('opens both halves outward with the cabin sill split and the interactive latch attached', () => {
  const root = new T.Group(),
    cabin = group(root)
  const paint = new T.MeshStandardMaterial()
  const glass = paint.clone()
  const parts = { glass, yellow: paint, seal: paint, pad: paint } as Finishes
  const doors = clamshell(root)
  const { doorLower, doorUpper } = doors
  const latch = group(root, 0.35, 0.245, 0.22)
  latch.name = 'doorLatched'
  box(cabin, paint, 0.373, 0.3, 0, 0.02, 0.02, 1.7)
  box(cabin, glass, 0.397, 0.67, -0.28, 0.002, 0.69, 1.28)
  hangDoors(cabin, doors, parts)
  const ray = new T.Raycaster(new T.Vector3(0.7, 0.3, 0), new T.Vector3(-1, 0, 0), 0, 0.5)
  root.updateMatrixWorld()
  expect(ray.intersectObject(cabin)).toHaveLength(0)
  expect(ray.intersectObject(doorLower).length).toBeGreaterThan(0)
  expect(doorLower.position.y).toBe(jamb.bottom)
  expect(doorUpper.position.y).toBe(jamb.top)
  expect(latch.parent).toBe(doorLower)
  for (const panel of [doorLower, doorUpper])
    panel.setRotationFromAxisAngle(panel.axis, Math.PI / 2)
  root.updateMatrixWorld()
  expect(ray.intersectObject(doorLower)).toHaveLength(0)
  expect(latch.getWorldPosition(new T.Vector3()).x).toBeGreaterThan(0.9)
  expect(new T.Box3().setFromObject(doorUpper).max.x).toBeGreaterThan(1)
})
