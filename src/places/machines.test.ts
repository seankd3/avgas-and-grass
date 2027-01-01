import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { span } from '../airframe/planform'
import { feather } from '../airframe/tail'
import { collisions } from '../collision'
import { localPoint, strips } from '../land'
import { tires } from '../sim/gear'
import { hangar } from './buildings'
import { hangarBay, shopStations } from './hangar'
import { lighting } from './light'
import { emitShopMachine, SHOP_MACHINE_IDS, shopMachineFootprint } from './machines'
import { finish, siding } from './materials'
import { Yard } from './yard'

const base = strips[0]
const bay = localPoint(base, hangarBay.x, hangarBay.z)
const floor = base.y + hangarBay.floor

it('stocks one of each portable shop model at home', () => {
  expect(SHOP_MACHINE_IDS).toEqual([
    'workbench',
    'drill-press',
    'welder',
    'lathe',
    'milling-machine',
    'engine-hoist',
    'hydraulic-press',
    'generator',
  ])
  expect(shopStations.map(([id]) => id).sort()).toEqual([...SHOP_MACHINE_IDS].sort())
})

it.each(SHOP_MACHINE_IDS)('%s is finite, outward wound, seated and tightly boxed', (id) => {
  const yard = new Yard(base, [])
  const root = new T.Group(),
    material = new T.MeshStandardMaterial()
  emitShopMachine(yard, id)
  yard.bake(root, material, material, false)
  expect(root.children).toHaveLength(1)
  const mesh = root.children[0] as T.Mesh
  const geo = mesh.geometry
  try {
    const { position, normal, uv, finishId } = geo.attributes
    const indices = geo.index!
    for (const attr of Object.values(geo.attributes)) expect(attr.array.every(Number.isFinite)).toBe(true)
    expect(uv.array.every((v) => v > 0 && v < 1)).toBe(true)
    expect(finishId.array.includes(finish.paint)).toBe(true)
    const a = new T.Vector3(),
      b = new T.Vector3(),
      c = new T.Vector3(),
      n = new T.Vector3()
    let minDot = 1
    for (let i = 0; i < indices.count; i += 3) {
      a.fromBufferAttribute(position, indices.getX(i))
      b.fromBufferAttribute(position, indices.getX(i + 1)).sub(a)
      c.fromBufferAttribute(position, indices.getX(i + 2)).sub(a)
      b.cross(c).normalize()
      for (let j = 0; j < 3; j++)
        minDot = Math.min(minDot, b.dot(n.fromBufferAttribute(normal, indices.getX(i + j))))
    }
    expect(minDot).toBeGreaterThan(0)
    geo.computeBoundingBox()
    const { min, max } = geo.boundingBox!
    const { width, depth, height } = shopMachineFootprint(id)
    expect(width).toBeGreaterThanOrEqual(0.45)
    expect(width).toBeLessThan(2.4)
    expect(depth).toBeGreaterThanOrEqual(0.5)
    expect(depth).toBeLessThan(1.9)
    expect(height).toBeGreaterThanOrEqual(0.7)
    expect(height).toBeLessThan(2.35)
    expect(min.y).toBeCloseTo(0, 6)
    for (const gap of [
      min.x + width / 2,
      width / 2 - max.x,
      min.z + depth / 2,
      depth / 2 - max.z,
      height - max.y,
    ]) {
      expect(gap).toBeGreaterThanOrEqual(-1e-6)
      expect(gap).toBeLessThan(0.015)
    }
    // A single low bolt must not mask a set of floating legs.
    const feet = new T.Box3()
    for (let i = 0; i < position.count; i++)
      if (position.getY(i) < 1e-6) feet.expandByPoint(a.fromBufferAttribute(position, i))
    expect(feet.max.x - feet.min.x).toBeGreaterThan(width * 0.3)
    expect(feet.max.z - feet.min.z).toBeGreaterThan(depth * 0.3)
  } finally {
    geo.dispose()
    material.dispose()
  }
})

it('turns a lathe and solid together without moving other parts in a remote yard', () => {
  const yard = new Yard({ ...base, x: 108, y: 47, z: -80, type: 'outpost' }, [])
  yard.box(0xffffff, 0, 0, 0, 1, 1, 1)
  emitShopMachine(yard, 'lathe', -30, 0.5, 4, 1)
  const group = new T.Group(),
    material = new T.MeshStandardMaterial()
  yard.bake(group, material, material, false)
  const [box, lathe] = group.children as T.Mesh[]
  const bounds = new T.Box3().setFromObject(lathe)
  expect(new T.Box3().setFromObject(box).getCenter(new T.Vector3()).length()).toBe(0)
  const [solid] = yard.obstacles
  expect(solid).toMatchObject({ x: 78, y: 47.5, z: -76, w: 0.76, d: 1.9, h: 1.34 })
  expect(bounds.min.x).toBeCloseTo(-30 - solid.w / 2, 2)
  expect(bounds.max.x).toBeCloseTo(-30 + solid.w / 2, 2)
  expect(bounds.min.y).toBeCloseTo(0.5)
  expect(bounds.max.z).toBeCloseTo(4 + solid.d / 2)
  box.geometry.dispose()
  lathe.geometry.dispose()
  material.dispose()
})

it('keeps the Cub, approach and door track clear while blocking each station and leaving a walking aisle', async () => {
  const shell = new Yard(base, [])
  hangar(shell, new Yard(base, shell.obstacles))
  const world = await collisions(shell.obstacles)
  const point = (dx: number, dz: number, y = 0.5) => new T.Vector3(bay.x + dx, floor + y, bay.z + dz)
  try {
    for (const [id, x, z, turns] of shopStations) {
      const { width, depth, height } = shopMachineFootprint(id, turns)
      const solid = shell.obstacles.find((o) => o.x === bay.x + x && Math.abs(o.z - bay.z - z) < 1e-6)
      expect(solid, id).toMatchObject({ y: floor, w: width, d: depth, h: height })
      expect(Math.abs(z) - depth / 2).toBeGreaterThan(span + 2.3)
      expect(Math.abs(z) + depth / 2).toBeLessThan(hangarBay.depth / 2 - 0.45)
      expect(Math.abs(x) + width / 2).toBeLessThan(hangarBay.width / 2 - 1)
      expect(world.blocked(point(x, z)), id).toBe(true)
      expect(world.blocked(point(x, z - Math.sign(z) * (depth / 2 + 0.45))), id).toBe(false)
      for (const other of shell.obstacles) {
        if (other === solid || other.y >= floor + height) continue
        const gap = Math.max(
          Math.abs(other.x - bay.x - x) - (width + other.w) / 2,
          Math.abs(other.z - bay.z - z) - (depth + other.d) / 2,
        )
        expect(gap, id).toBeGreaterThan(0)
      }
    }
    // The relocated rolling chest must not overlap any wall, rack, barrel, or machine solid.
    const chestPos = localPoint(base, -28.35, 196.15)
    const chest = shell.obstacles.find(
      (o) => Math.abs(o.x - chestPos.x) < 1e-4 && Math.abs(o.z - chestPos.z) < 1e-4,
    )
    expect(chest).toBeDefined()
    for (const other of shell.obstacles) {
      if (other === chest || other.y >= floor + chest!.h || other.y + other.h <= floor) continue
      const gap = Math.max(
        Math.abs(other.x - chest!.x) - (chest!.w + other.w) / 2,
        Math.abs(other.z - chest!.z) - (chest!.d + other.d) / 2,
      )
      expect(gap, 'rolling chest clearance').toBeGreaterThan(0)
    }
    // The sliding doors are partly shut. Test the inside wing sweep, the
    // real elevator mesh at Tundra three-point attitude, and the actual 4.6 m opening.
    const noseOut = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -Math.PI / 2)
    for (let x = -3; x <= 6; x += 0.5)
      for (const dz of [-1.9, 0, 1.9]) expect(world.hits(point(x, dz, 1.2), noseOut)).toBe(false)
    for (let x = -5; x <= 13; x += 0.5)
      for (const dz of [-1.95, 0, 1.95]) expect(world.blocked(point(x, dz))).toBe(false)
    const tailMat = new T.MeshBasicMaterial()
    const elevator = feather(new T.Group(), tailMat, 'elevator')
    const attitude = noseOut
      .clone()
      .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), tires.Tundra.threePoint))
    const pos = elevator.attributes.position
    const v = new T.Vector3()
    let penetrations = 0
    for (let x = -2.5; x <= 6; x += 0.5) {
      for (const dz of [-1.9, 0, 1.9]) {
        const origin = point(x, dz, tires.Tundra.clearance)
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyQuaternion(attitude).add(origin)
          for (const o of shell.obstacles) {
            if (
              Math.abs(v.x - o.x) < o.w / 2 &&
              Math.abs(v.z - o.z) < o.d / 2 &&
              v.y >= o.y &&
              v.y <= o.y + o.h
            ) {
              penetrations++
            }
          }
        }
      }
    }
    expect(penetrations).toBe(0)
    elevator.dispose()
    tailMat.dispose()
  } finally {
    world.dispose()
  }
})

it('merges the catalog into one owned geometry and releases source pieces and shared atlas resources', () => {
  const yard = new Yard(base, [])
  const root = new T.Group(),
    material = siding(),
    trim = new T.MeshStandardMaterial()
  const wear = new T.Texture()
  lighting(new T.Scene(), material, trim, wear)
  const released = [wear, material.map!, material.normalMap!, material.roughnessMap!].map((t) =>
    vi.spyOn(t, 'dispose'),
  )
  const pieces = vi.spyOn(yard, 'shape')
  for (const [i, id] of SHOP_MACHINE_IDS.entries()) emitShopMachine(yard, id, i * 3, hangarBay.floor, 0)
  const contacts = new T.Group()
  const contact = new T.MeshBasicMaterial()
  new Yard(base, []).shade(contacts, { ground: contact, pools: contact }, yard)
  expect(contacts.children).toHaveLength(1)
  const shade = contacts.children[0] as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  expect(shade.geometry.attributes.position.count).toBe(25 * SHOP_MACHINE_IDS.length)
  expect(new T.Box3().setFromObject(shade).min.y).toBeCloseTo(hangarBay.floor, 2)
  shade.geometry.dispose()
  shade.material.dispose()
  expect(released[0]).not.toHaveBeenCalled()
  const sources = pieces.mock.calls.map(([, g]) => vi.spyOn(g, 'dispose'))
  yard.bake(root, material, trim, false)
  expect(root.children).toHaveLength(1)
  for (const dispose of sources) expect(dispose).toHaveBeenCalledTimes(1)
  const mesh = root.children[0] as T.Mesh
  expect(mesh.material).toBe(material)
  expect(mesh.geometry.groups).toHaveLength(0)
  expect(mesh.geometry.index!.count / 3).toBeLessThan(12000)
  mesh.geometry.dispose()
  material.dispose()
  trim.dispose()
  // A second settlement mesh can reference the same atlas during teardown.
  material.dispose()
  for (const dispose of released) expect(dispose).toHaveBeenCalledTimes(1)
})
