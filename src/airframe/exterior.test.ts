import * as T from 'three'
import { expect, it } from 'vitest'
import { mainCasing } from './gear'
import { Plane } from '../flight'
import { anchors } from '../player/anchors'
import { datum } from '../sim/parts/n72ak'
import { IN } from '../sim/parts/units'
import { section } from './planform'
import { gear, tires, threePoint } from '../sim/gear'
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

it('puts the wing, fuel cap and lift strut ends at the drawn stations', () => {
  const leading = section(2, 0, 1).z
  expect(leading).toBeCloseTo(-datum.forward, 6)
  expect((section(2, 1, 1).z - leading) / IN).toBeCloseTo(62.5, 6)
  for (const { cap: [x, y, z] } of anchors.tanks) {
    const surface = section(Math.abs(x), 0.29, 1, false)
    expect(z).toBeCloseTo(surface.z, 6)
    expect(y - surface.y).toBeCloseTo(0.026, 6)
  }
  for (const { b: [x, y, z] } of anchors.rods.filter(({ b }) => b[1] > 0)) {
    const skin = section(Math.abs(x), z < 0 ? 0.165 : 0.68, -1)
    expect([y, z]).toEqual([skin.y, skin.z])
  }
})

it('rests on all three tyre patches after reset and a wheel swap', () => {
  const p = new Plane()
  for (const [wheels, degrees] of [['Tundra', 11.5], ['Standard', 10.5]] as const) {
    expect(p.wheels).toBe(wheels)
    expect(T.MathUtils.radToDeg(p.pitch)).toBeCloseTo(degrees, 1)
    const c = Math.cos(p.pitch), s = Math.sin(p.pitch)
    for (const [i, strut] of gear(wheels).entries()) {
      const [ahead, up, right] = strut.at
      expect((datum.forward - ahead) / IN).toBeCloseTo(i === 2 ? 200 : 2, 6)
      const axleY = up + p.gearCompression[i] / c
      expect(p.clearance + ahead * s + axleY * c).toBeCloseTo(strut.radius, 6)
      if (i < 2) expect(anchors.wheels[i]).toEqual([right, axleY, -ahead])
    }
    p.swap()
  }
})

it('flattens the loaded shoulder in the ground plane and restores the original unloaded mesh', () => {
  const geometry = mainCasing('Tundra')
  const { radius } = tires.Tundra
  geometry.computeBoundingBox()
  const size = geometry.boundingBox!.getSize(new T.Vector3())
  expect(size.x).toBeCloseTo(13 * 0.0254, 6)
  expect(size.y).toBeCloseTo(29 * 0.0254, 6)
  expect(size.z).toBeCloseTo(size.y, 6)
  const position = geometry.attributes.position as T.BufferAttribute
  const rest = position.array.slice()
  const patch = contactPatch(geometry, radius, threePoint)
  expect(position.usage).toBe(T.StreamDrawUsage)
  const before = position.version
  patch(1)
  expect(position.version).toBeGreaterThan(before)
  const compressed = position.version
  patch(1.001)
  expect(position.version).toBe(compressed)
  const point = new T.Vector3()
  let grounded = 0
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyAxisAngle(new T.Vector3(1, 0, 0), threePoint)
    expect(point.y).toBeGreaterThanOrEqual(-radius - 1e-6)
    if (point.y < -radius + 1e-5 && Math.abs(point.x) > 0.03) grounded++
  }
  expect(grounded).toBeGreaterThan(0)
  patch(0)
  expect(position.version).toBeGreaterThan(compressed)
  expect(position.array).toEqual(rest)
})

it('opens both halves outward with the cabin sill split and the interactive latch attached', () => {
  const root = new T.Group(),
    cabin = group(root)
  const paint = new T.MeshStandardMaterial()
  const glass = paint.clone()
  const parts = { glass, yellow: paint, seal: paint, pad: paint, metal: paint } as Finishes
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
