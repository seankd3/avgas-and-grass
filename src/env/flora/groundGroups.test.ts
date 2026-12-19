import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude } from '../../land'
import { groundModels } from '../boughs'
import { capacity, groundPlots } from './cover'
import { besideLimb, groundGroup, localRelief, plant, wetSite } from './groundGroups'

it('uses the survey when available, including dry sites on an otherwise wet bench', () => {
  expect(wetSite(20, 8, 52)).toBe(true)
  expect(wetSite(20, 8, 53)).toBe(false)
  expect(wetSite(40, -219, 200)).toBe(true)
  expect(wetSite(40, -219, 12, { wetness: 0.3, tussock: 0.2 })).toBe(false)
  expect(wetSite(20, 8, 200, { wetness: 0.3, tussock: 0.21 })).toBe(true)
})

const site = {
  x: 42, z: 8, inner: true, roll: 0.1, patch: 0.5, heath: 0.5,
  shade: 0.5, rise: 0, wet: false, fallen: false,
}

it('caps raised dry ground with lichen and follows a limb across the plot seam', () => {
  const slope = (x: number, z: number) => 14 + x / 4 - z / 2
  const west = localRelief(0, 0, slope), east = localRelief(8, 0, slope)
  const y = slope(8, 3) + 0.03
  const rise = west(8, 3, y)
  expect(rise).toBeCloseTo(0.03)
  expect(east(8, 3, y)).toBe(rise)
  expect(groundGroup(site)).toBe(plant.grass)
  expect(groundGroup({ ...site, rise })).toBe(plant.lichen)
  expect(groundGroup({ ...site, rise, wet: true })).toBe(plant.moss)
  const limb = [{ x: 7, z: 3, dx: 2, dz: 0 }]
  expect(besideLimb(10.5, 3, limb)).toBe(false)
  const fallen = besideLimb(9.5, 3, limb)
  expect(groundGroup({ ...site, rise, fallen })).toBe(plant.moss)
})

it('favours fireweed on dry recovering margins while birch persists on older ones', () => {
  const margin = { ...site, inner: false }
  const burn = (burnAge: number) => ({ ...margin, habitat: { burnAge, dwarfBirch: 0.1 } })
  expect(groundGroup(burn(2))).toBe(plant.dwarf)
  expect(groundGroup(burn(9))).toBe(plant.fireweed)
  expect(groundGroup(burn(21))).toBe(plant.dwarf)
  expect(groundGroup({ ...burn(9), wet: true })).toBe(plant.dwarf)
  expect(groundGroup({ ...burn(9), x: 65 })).toBe(plant.grass)
})

it('never upgrades a candidate beyond its original vertex allowance', () => {
  const { cover } = groundModels()
  const vertices = cover.map((g) => g.getAttribute('position').count)
  for (const inner of [false, true])
    for (const roll of [0, 0.149, 0.15, 0.3, 0.57, 0.571, 0.9])
      for (const wet of [false, true])
        for (const fallen of [false, true])
          for (const x of [20, 42, 65]) {
            const group = groundGroup({ ...site, x, inner, roll, wet, fallen })
            const original = !inner ? plant.grass : roll < 0.15 ? plant.moss : roll > 0.57 ? plant.blades : plant.grass
            if (group !== undefined) expect(vertices[group]).toBeLessThanOrEqual(vertices[original])
          }
})

it('restores the spruce walk after eviction, with exposed litter, rooted logs and grouped seed heads', () => {
  const { cover, log } = groundModels()
  const material = new T.MeshBasicMaterial()
  const batch = (g: T.BufferGeometry) => new T.InstancedMesh(g, material, capacity)
  const plants = cover.map(batch), logs = batch(log)
  const meshes = [...plants, logs, batch(cover[0]), batch(cover[0])]
  const scatter = groundPlots(altitude, plants, logs, meshes[10], meshes[11])
  function visit(x: number, z: number) {
    for (const mesh of meshes) mesh.count = 0
    scatter(new T.Vector3(x, altitude(x, z) + 1.7, z))
  }
  const snapshot = () => meshes.map((m) => m.instanceMatrix.array.slice(0, 16 * m.count))
  const roots = (mesh: T.InstancedMesh) => Array.from({ length: mesh.count }, (_, i) => {
    const matrix = new T.Matrix4()
    mesh.getMatrixAt(i, matrix)
    return new T.Vector3().setFromMatrixPosition(matrix)
  })

  visit(40, -219)
  // Measured on 1b76b42 here, including logs. Neither river shrub is present.
  expect(meshes.reduce((n, m) => n + m.count, 0)).toBeLessThanOrEqual(3230)
  expect(meshes.reduce((n, m) => n + m.count * m.geometry.getAttribute('position').count, 0)).toBeLessThanOrEqual(86352)
  const seeds = roots(plants[plant.sedge])
  expect(seeds.length).toBeLessThan(202 / 2)
  const grouped = seeds.filter((p) => seeds.some((q) => p !== q && p.distanceTo(q) < 2.5))
  expect(grouped.length).toBeGreaterThan(seeds.length * 0.75)
  expect(plants.flatMap(roots).some((p) => Math.hypot(p.x - 34, p.z + 216) < 3)).toBe(false)

  const moss = roots(plants[plant.moss])
  const limbs = roots(logs).map(({ x, z }, i) => {
    const m = new T.Matrix4()
    logs.getMatrixAt(i, m)
    const length = new T.Vector3().setFromMatrixColumn(m, 0).length()
    for (const end of [-0.5, 0.5]) {
      const p = new T.Vector3(end, 0, 0).applyMatrix4(m)
      expect(p.y - altitude(p.x, p.z)).toBeCloseTo(length * 0.015, 3)
      // Both ends of the actual bark, including the narrower snapped end,
      // must touch the sloping bed even though the centreline sits above it.
      const vertices = log.getAttribute('position')
      let clearance = Infinity
      for (let j = 0; j < vertices.count; j++) {
        if (Math.abs(vertices.getX(j) - end) > .06) continue
        p.fromBufferAttribute(vertices, j).applyMatrix4(m)
        clearance = Math.min(clearance, p.y - altitude(p.x, p.z))
      }
      expect(clearance).toBeLessThanOrEqual(0)
    }
    return { x, z, dx: m.elements[0] / 2, dz: m.elements[2] / 2 }
  })
  expect(moss.filter((p) => besideLimb(p.x, p.z, limbs)).length).toBeGreaterThan(20)
  const original = snapshot()
  visit(65, 8)
  visit(60, -219)
  visit(40, -219)
  expect(snapshot()).toEqual(original)
})

it('closes both broken ends of the fallen trunk and keeps the wood and moss rigid', () => {
  const { log } = groundModels()
  const { position, normal, flex } = log.attributes
  const points = Array.from(log.index!.array, (i) => new T.Vector3().fromBufferAttribute(position, i))
  const face = new T.Triangle(),
    n = new T.Vector3()
  const joins = new Map<string, number>()
  for (let i = 0; i < points.length; i += 3) {
    face.set(points[i], points[i + 1], points[i + 2]).getNormal(n)
    for (let j = 0; j < 3; j++) {
      const index = log.index!.getX(i + j)
      expect(flex.getX(index)).toBe(-2)
      expect(n.dot(new T.Vector3().fromBufferAttribute(normal, index))).toBeGreaterThan(0)
      // Check the uninterrupted shell independently of the embedded limbs.
      if (i >= 26 * 3) continue
      const key = [points[i + j], points[i + ((j + 1) % 3)]]
        .map((p) => p.toArray().join(','))
        .sort()
        .join('/')
      joins.set(key, (joins.get(key) ?? 0) + 1)
    }
  }
  expect([...joins.values()].every((count) => count === 2)).toBe(true)
})
