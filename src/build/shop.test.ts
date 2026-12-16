import * as T from 'three'
import { describe, expect, it, vi } from 'vitest'
import { compileAssembly } from '../engineering'
import { SHOP_MACHINE_IDS, shopMachineFootprint } from '../places/machines'
import { raycastField } from './attach'
import { fixture, toolId, tools, type Tool } from './equipment'
import { createFieldRenderer, solidsOf } from './render'
import { extentOf, machineExtent, machineGeometry, shopMachineId } from './shop'
import { blueprint, bounds, compiledOf, emptyField, type FieldState, place, radiusOf, type WorldPose } from './state'

const at = (i: number, yaw = 0): WorldPose => ({ x: 100 + i * 4, y: 30, z: -50, yaw })

function fieldOf(list: readonly Tool[], yaw = 0) {
  let field: FieldState = emptyField()
  list.forEach((t, i) => (field = place(field, toolId(t), t, fixture(t), at(i, yaw)).field))
  return field
}

function renderer() {
  const scene = new T.Scene()
  const view = createFieldRenderer(scene)
  const ghost = () => scene.children.find((o): o is T.Mesh => o instanceof T.Mesh && o.renderOrder === 3)!
  const meshes = (id: string) => {
    const out: T.Mesh[] = []
    scene.getObjectByName('build:' + id)!.traverse((o) => o instanceof T.Mesh && out.push(o))
    return out
  }
  return { scene, view, ghost, meshes }
}

it('maps every field tool to its own 1997 shop model', () => {
  const ids = tools.map(shopMachineId)
  expect(new Set(ids).size).toBe(tools.length)
  expect([...ids].sort()).toEqual([...SHOP_MACHINE_IDS].sort())
  expect(shopMachineId('bench')).toBe('workbench')
  expect(shopMachineId('drill')).toBe('drill-press')
  expect(shopMachineId('mill')).toBe('milling-machine')
  expect(shopMachineId('hoist')).toBe('engine-hoist')
  expect(shopMachineId('press')).toBe('hydraulic-press')
})

it('sizes a machine by its shop model and anything else by its solid parts', () => {
  for (const t of tools) {
    const { width, height, depth } = shopMachineFootprint(shopMachineId(t))
    const box = extentOf(toolId(t), compileAssembly(fixture(t)))
    expect(box).toEqual({ min: [-width / 2, 0, -depth / 2], max: [width / 2, height, depth / 2] })
    expect(radiusOf(box)).toBeCloseTo(Math.hypot(width, depth) / 2, 9)
  }
  const shelter = compileAssembly(blueprint('shelter')!.make())
  expect(extentOf('shelter', shelter)).toBe(bounds(shelter))
})

describe.each(tools)('%s', (t) => {
  it('bakes into one finite, outward-wound, grounded mesh in the settlement atlas', () => {
    const g = machineGeometry(t)
    try {
      const { position, normal, uv, color, finishId } = g.attributes
      for (const a of [position, normal, uv, color, finishId]) expect(a.count).toBe(position.count)
      for (const a of Object.values(g.attributes)) expect(a.array.every(Number.isFinite)).toBe(true)
      expect(uv.array.every((v) => v > 0 && v < 1)).toBe(true)
      expect(position.count).toBeGreaterThan(100)
      const idx = g.index!
      const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), n = new T.Vector3()
      let minDot = 1
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(position, idx.getX(i))
        b.fromBufferAttribute(position, idx.getX(i + 1)).sub(a)
        c.fromBufferAttribute(position, idx.getX(i + 2)).sub(a)
        b.cross(c).normalize()
        for (let j = 0; j < 3; j++) minDot = Math.min(minDot, b.dot(n.fromBufferAttribute(normal, idx.getX(j + i))))
      }
      expect(minDot).toBeGreaterThan(0)
      const { min, max } = g.boundingBox!
      const { width, height, depth } = shopMachineFootprint(shopMachineId(t))
      expect(min.y).toBeCloseTo(0, 6)
      for (const gap of [min.x + width / 2, width / 2 - max.x, min.z + depth / 2, depth / 2 - max.z, height - max.y]) {
        expect(gap).toBeGreaterThanOrEqual(-1e-6)
        expect(gap).toBeLessThan(0.015)
      }
    } finally {
      g.dispose()
    }
  })

  it('collides as the whole shop model, turned with the build', () => {
    const { width, height, depth } = shopMachineFootprint(shopMachineId(t))
    for (const yaw of [0, 0.7, -Math.PI / 2]) {
      const b = fieldOf([t], yaw).builds[0]
      const solids = solidsOf(compiledOf(b), b)
      expect(solids).toHaveLength(1)
      const [s] = solids
      expect(s.id).toBe(b.id + ':' + shopMachineId(t))
      expect(s.half).toEqual([width / 2, height / 2, depth / 2])
      expect(s.position.x).toBeCloseTo(b.pose.x, 9)
      expect(s.position.y).toBeCloseTo(b.pose.y + height / 2, 9)
      expect(s.position.z).toBeCloseTo(b.pose.z, 9)
      // The front right corner of the model lands where the build's yaw takes it.
      const corner = new T.Vector3(width / 2, height / 2, depth / 2).applyQuaternion(s.quaternion).add(s.position)
      const c = Math.cos(yaw), sn = Math.sin(yaw)
      expect(corner.x).toBeCloseTo(b.pose.x + c * (width / 2) + sn * (depth / 2), 9)
      expect(corner.z).toBeCloseTo(b.pose.z - sn * (width / 2) + c * (depth / 2), 9)
      expect(corner.y).toBeCloseTo(b.pose.y + height, 9)
    }
  })
})

it('draws each placed machine as one shared shop-model mesh, and its ghost from the same geometry', () => {
  const { view, ghost, meshes } = renderer()
  const field = fieldOf([...tools, 'bench'])
  view.sync(field)
  const drawn = field.builds.map((b) => meshes(b.id))
  for (const [i, list] of drawn.entries()) {
    const b = field.builds[i]
    expect(list, b.id).toHaveLength(1)
    const [m] = list
    expect(m.castShadow && m.receiveShadow).toBe(true)
    expect((m.material as T.MeshStandardMaterial).vertexColors).toBe(true)
    expect(m.parent!.position.toArray()).toEqual([b.pose.x, b.pose.y, b.pose.z])
    expect(m.position.toArray()).toEqual([0, 0, 0])
    const { width, height, depth } = shopMachineFootprint(shopMachineId(tools[i % tools.length]))
    const box = m.geometry.boundingBox!
    expect(box.min.y).toBeCloseTo(0, 6)
    expect(box.max.y).toBeCloseTo(height, 1)
    expect(box.max.x - box.min.x).toBeCloseTo(width, 1)
    expect(box.max.z - box.min.z).toBeCloseTo(depth, 1)
  }
  // Every machine shares the atlas material, and a second bench its geometry.
  expect(new Set(drawn.map(([m]) => m.material)).size).toBe(1)
  expect(drawn[tools.length][0].geometry).toBe(drawn[0][0].geometry)
  for (const [i, t] of tools.entries()) {
    view.ghost({ key: 'bp:' + toolId(t), compiled: compileAssembly(fixture(t)), blueprint: toolId(t), position: new T.Vector3(), quaternion: new T.Quaternion(), ok: true })
    expect(ghost().visible).toBe(true)
    expect(ghost().geometry).toBe(drawn[i][0].geometry)
  }
  // A blueprint that is no machine keeps its own parts.
  const shelter = compileAssembly(blueprint('shelter')!.make())
  view.ghost({ key: 'bp:shelter', compiled: shelter, blueprint: 'shelter', position: new T.Vector3(), quaternion: new T.Quaternion(), ok: true })
  expect(drawn.some(([m]) => m.geometry === ghost().geometry)).toBe(false)
  view.dispose()
})

it('keeps a shared model while another machine uses it, and frees it once with the renderer', () => {
  const { view, ghost, meshes } = renderer()
  const field = fieldOf(['lathe', 'lathe'])
  view.sync(field)
  const g = meshes(field.builds[0].id)[0].geometry
  const freed = vi.spyOn(g, 'dispose')
  view.sync({ ...field, builds: field.builds.slice(1) })
  expect(freed).not.toHaveBeenCalled()
  expect(meshes(field.builds[1].id)[0].geometry).toBe(g)
  view.sync(emptyField())
  expect(freed).not.toHaveBeenCalled()
  // Placed again, it draws from the same model.
  view.sync(field)
  expect(meshes(field.builds[0].id)[0].geometry).toBe(g)
  view.ghost({ key: 'bp:outfit:lathe', compiled: compiledOf(field.builds[0]), blueprint: 'outfit:lathe', position: new T.Vector3(), quaternion: new T.Quaternion(), ok: false })
  expect(ghost().geometry).toBe(g)
  view.dispose()
  expect(freed).toHaveBeenCalledTimes(1)
  expect(() => view.dispose()).not.toThrow()
  expect(freed).toHaveBeenCalledTimes(1)
})

it('raycasts real 3D shop geometry, lets rays pass through open frames, and reports honest machine identity', () => {
  // The workbench's back board stands 1.4 m up, above any part of the folding fixture.
  const field = fieldOf(['bench'], Math.PI / 2)
  const b = field.builds[0]
  const hit = raycastField(field, [b.pose.x - 3, b.pose.y + 1.4, b.pose.z], [1, 0, 0], 5)!
  expect(hit).toBeDefined()
  expect(hit.build).toBe(b)
  expect(hit.path).toBe('workbench')
  expect(hit.normal[0]).toBeCloseTo(-1, 6)
  expect(raycastField(field, [b.pose.x - 3, b.pose.y + 1.9, b.pose.z], [1, 0, 0], 5)).toBeUndefined()

  // Front-facing ray on the visible vise (X = -0.72) and bare timber top (X = +0.60) both identify the workbench, never bogus fixture parts.
  const frontBench = fieldOf(['bench'])
  const fb = frontBench.builds[0]
  const viseHit = raycastField(frontBench, [fb.pose.x - 0.72, fb.pose.y + 1.06, fb.pose.z + 2], [0, 0, -1], 5)!
  expect(viseHit).toBeDefined()
  expect(viseHit.path).toBe('workbench')
  const topHit = raycastField(frontBench, [fb.pose.x + 0.6, fb.pose.y + 3, fb.pose.z], [0, -1, 0], 5)!
  expect(topHit).toBeDefined()
  expect(topHit.path).toBe('workbench')
  expect(topHit.point[1]).toBeCloseTo(fb.pose.y + 0.92, 2)

  // Aiming through the open H-frame of a hydraulic press hits the workbench behind it, not the press.
  const pressFirst = place(emptyField(), 'outfit:press', 'Hydraulic press', fixture('press'), { x: 0, y: 30, z: -1.52, yaw: 0 }).field
  const both = place(pressFirst, 'outfit:bench', 'Folding workbench', fixture('bench'), { x: 0, y: 30, z: -2.9, yaw: 0 }).field
  const through = raycastField(both, [0, 30.22, 0], [0, 0, -1], 5)!
  expect(through).toBeDefined()
  expect(through.build.blueprint).toBe('outfit:bench')
  expect(through.path).toBe('workbench')
})
