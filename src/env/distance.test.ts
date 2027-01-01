import { expect, it } from 'vitest'
import * as T from 'three'
import { altitude, approach, setCloseRelief } from '../land'
import type { Obstacles } from '../world'
import { scatter } from './scatter'
import { plantPacked, STEM_STRIDE } from './plant'
import { streamStands } from './stands'
import { patch } from './tiles'
import { treeline } from './treeline'

it('owns each warped root once across plot seams, independent of streaming order', () => {
  function roots(left: number, top: number, right: number, bottom: number) {
    const points: string[] = []
    scatter(left, top, right, bottom, 8, (x, z) => points.push(x + ',' + z))
    return points
  }
  const whole = roots(-192, -384, 192, 0)
  const plots = [0, -192].flatMap((x) =>
    [-192, -384].flatMap((z) => roots(x, z, x + 192, z + 192)),
  )
  expect(plots.sort()).toEqual(whole.sort())
  expect(new Set(plots).size).toBe(plots.length)
  // The old 8 m plots left a 2 m gap through every row and column.
  for (const axis of [0, 1]) {
    const edges = plots.filter((p) => Math.abs(Number(p.split(',')[axis]) % 8) < 1)
    expect(edges.length).toBeGreaterThan(plots.length * 0.08)
  }
})

it('plants the same trees, including height and girth, before and after close ground arrives', () => {
  const plots = () => [[-2, -16], [-1, -18], [-4, -5], [1, -9]].map(([i, j]) => plantPacked(i, j))
  const survey = plots()
  expect(survey[0].length).toBeGreaterThan(200 * STEM_STRIDE)
  try {
    setCloseRelief((x, z) => .4 * Math.cos(x / 8) * Math.cos(z / 13))
    expect(plots()).toEqual(survey)
  } finally {
    setCloseRelief()
  }
})

it('keeps streamed collisions at rendered roots even after eviction and reload', () => {
  const scene = new T.Scene()
  const obstacles: Obstacles = []
  const cards = new T.PlaneGeometry()
  const stands = streamStands(scene, obstacles, cards, new T.MeshBasicMaterial(), [])
  const camera = new T.Vector3(-264, 80, -3600)
  stands.update(camera)
  const mesh = scene.children.find((o) => o instanceof T.InstancedMesh) as T.InstancedMesh
  const matrix = new T.Matrix4()
  mesh.getMatrixAt(0, matrix)
  const p = new T.Vector3().setFromMatrixPosition(matrix)
  const hits = () => obstacles.nearby!(p, (tree) =>
    Math.abs(tree.x - p.x) < 0.001 && Math.abs(tree.z - p.z) < 0.001 &&
    Math.abs(tree.h - matrix.elements[5]) < 0.001,
  )
  expect(hits()).toBe(true)
  stands.update(new T.Vector3(5500, 20, 2000))
  expect(hits()).toBe(false)
  stands.update(camera)
  expect(hits()).toBe(true)
  cards.dispose()
})

it('samples distant crowns off the terrain lattice and outside protected approaches', () => {
  const sample = treeline()
  const points = sample(0, -3072)!
  const roots = points.geometry.getAttribute('position')
  expect(roots.count).toBeGreaterThan(10)
  for (let i = 0; i < roots.count; i++) {
    const x = roots.getX(i), z = roots.getZ(i)
    expect(approach(x, z)).toBe(false)
    expect(roots.getY(i)).toBeCloseTo(altitude(x, z), 2)
  }
  expect(sample(0, -3072)!.geometry.getAttribute('position').array).toEqual(roots.array)
})

it('shares the curvature used for rock occlusion across patch borders', () => {
  const a = patch(-3072, -6144, 512).getAttribute('grove')
  const b = patch(-2560, -6144, 512).getAttribute('grove')
  for (let j = 0; j < 17; j++) {
    expect(a.getZ(j * 17 + 16)).toBe(b.getZ(j * 17))
  }
})
