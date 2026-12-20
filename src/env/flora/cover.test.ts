import { expect, it } from 'vitest'
import * as T from 'three'
import { altitude, apron, bank, stripDistance, strips } from '../../land'
import { groundModels } from '../boughs'
import { capacity, groundPlots, plantBed } from './cover'

it('restores the same rooted cover after plot eviction and keeps the strip and apron clear', () => {
  const { cover, log } = groundModels()
  const material = new T.MeshBasicMaterial()
  const batch = (geometry: T.BufferGeometry) => new T.InstancedMesh(geometry, material, capacity)
  const plants = cover.map(batch)
  const logs = batch(log),
    alder = batch(cover[0]),
    willow = batch(cover[0])
  const meshes = [...plants, logs, alder, willow]
  const scatter = groundPlots(altitude, plants, logs, alder, willow)
  function visit(x: number, z: number, agl = 1.7) {
    for (const mesh of meshes) mesh.count = 0
    scatter(new T.Vector3(x, altitude(x, z) + agl, z))
    return meshes.reduce((n, mesh) => n + mesh.count, 0)
  }
  const count = visit(20, 8)
  expect(count).toBeGreaterThan(0)
  // Seed heads belong to patches of mature tussocks, never to the
  // short, wide infill that repeats underfoot at every step.
  const [grass, sedge] = plants
  expect(sedge.count).toBeGreaterThan(0)
  expect(sedge.count).toBeLessThan(grass.count / 3)
  const matrix = new T.Matrix4()
  const scale = new T.Vector3()
  for (let i = 0; i < sedge.count; i++) {
    sedge.getMatrixAt(i, matrix)
    scale.setFromMatrixScale(matrix)
    expect(scale.x / scale.y).toBeCloseTo(1.7)
  }
  const snapshot = () => meshes.map((m) => m.instanceMatrix.array.slice(0, m.count * 16))
  const original = snapshot()
  for (const transforms of original) {
    for (let i = 0; i < transforms.length; i += 16) {
      const x = transforms[i + 12],
        z = transforms[i + 14]
      if (apron(x, z) < 3 || stripDistance(strips[0], x, z) < 5 || bank(x, z) < 4)
        throw new Error(`Plant on protected ground at ${x}, ${z}`)
    }
  }
  visit(248, -10)
  expect(alder.count).toBeGreaterThan(0)
  expect(willow.count).toBeGreaterThan(0)
  expect(visit(248, -10, 90)).toBe(0)
  expect(visit(20, 8)).toBe(count)
  expect(snapshot()).toEqual(original)
  // Approach across the plot corner from the opposite side after eviction.
  // The warm-up ring must see the same neighbouring logs as the cold visit.
  visit(-128, 128)
  for (let i = 24; i > 0; i--) visit(20 - i, 8 + i, 26 + i / 10)
  expect(visit(20, 8)).toBe(count)
  expect(snapshot()).toEqual(original)
})

it('seats rotated tufts on both terrain triangles with a bounded plot cache', () => {
  let calls = 0
  // A bank with an abrupt change of grade at the diagonal.
  const surface = (x: number, z: number) => 10 + .3 * x + .4 * Math.max(0, z - x)
  const bed = plantBed((x, z) => { calls++; return surface(x, z) })
  bed.begin(0, 0)
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
    const matrix = new T.Matrix4().makeRotationY(1.41).scale(new T.Vector3(.46,.3,.46))
    matrix.setPosition(i, 17, j)
    bed.seat(matrix, .02)
    const center = new T.Vector3().setFromMatrixPosition(matrix)
    expect(center.y).toBeCloseTo(surface(i, j) - .02)
    if (i === j) continue
    for (const axis of [0, 2]) {
      const basis = new T.Vector3().setFromMatrixColumn(matrix, axis)
      expect(basis.length()).toBeCloseTo(.46)
      const end = center.clone().addScaledVector(basis, .5)
      expect(end.y).toBeCloseTo(surface(end.x, end.z) - .02)
    }
  }
  expect(calls).toBeLessThanOrEqual(25)
})

it('shares lattice heights across both rings and replaces wrapped nodes on a 64 m jump', () => {
  const { cover, log } = groundModels()
  const material = new T.MeshBasicMaterial()
  const batch = (geometry: T.BufferGeometry) => new T.InstancedMesh(geometry, material, capacity)
  const plants = cover.map(batch)
  const logs = batch(log), alder = batch(cover[0]), willow = batch(cover[0])
  const grade = (x: number, z: number) => 25 + x * .03 + z * .02
  let reads = 0
  const scatter = groundPlots((x, z) => {
    if (x === 40 && z === -216) reads++
    return grade(x, z)
  }, plants, logs, alder, willow)
  const z = -219.25
  for (const x of [40.25, 104.25, 40.25]) {
    for (const mesh of [...plants, logs, alder, willow]) mesh.count = 0
    scatter(new T.Vector3(x, grade(x, z) + 1.7, z))
    let checked = 0
    for (const mesh of plants) {
      const m = mesh.instanceMatrix.array
      for (let i = 0; i < mesh.count * 16; i += 16) {
        const depth = grade(m[i + 12], m[i + 14]) - m[i + 13]
        if (Math.min(Math.abs(depth - .02), Math.abs(depth - .045)) > 1e-5)
          throw new Error(`Wrong terrain node at ${m[i + 12]}, ${m[i + 14]}`)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(0)
  }
  // The central node is reused by both grids but the distant visit
  // replaces it with the sample at (104, -216) in the same slot.
  expect(reads).toBe(2)
})
