import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { stream } from './tiles'

// Keep real streaming, shared geometry and pool growth. A tiny flat lattice
// and a single quad per brush plot are enough to exercise the ownership.
vi.mock('./patch', () => ({ cells: 1, row: 2, count: 8, canopyLift: 0, patchIndices: new Uint16Array(30) }))
vi.mock('./treeline', () => ({ grovePrefetchRange: 0, treelineMaterial: () => new T.MeshBasicMaterial() }))
vi.mock('./groundBatch', () => ({ groundBatch: () => new T.PlaneGeometry() }))
vi.mock('./perimeter', () => ({
  exteriorTile: () => false,
  terrainPatch() {
    const g = new T.BufferGeometry()
    for (const name of ['position', 'normal', 'biome', 'grove', 'airfield']) {
      const size = name === 'position' || name === 'normal' ? 3 : 4
      g.setAttribute(name, new T.BufferAttribute(new Float32Array(8 * size), size))
    }
    return g.setIndex(new T.BufferAttribute(new Uint16Array(30), 1))
  },
}))

it('releases only evicted terrain, depth and brush draws while their materials stay in use', () => {
  const scene = new T.Scene()
  const land = new T.MeshBasicMaterial(), depth = new T.MeshBasicMaterial(), brush = new T.MeshBasicMaterial()
  const dry = () => { throw new Error('No water on this fixture') }
  const water = { addFromTerrain: () => null, flush() {}, add: dry, setVisible: dry, remove: dry, dispose() {} }
  const update = stream(scene, land, water, brush, () => {}, depth)
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const released: T.Object3D[] = []
  const draws = () => {
    const meshes: T.Mesh[] = []
    scene.traverse(o => {
      if (o instanceof T.Mesh && [land, depth, brush].includes(o.material)) meshes.push(o)
    })
    return meshes
  }
  try {
    update(new T.Vector3(0, 20, 0))
    const initial = draws()
    // A title tick is allowed to prepare only one visible geometry.
    // Once drained, sleep until another terrain update.
    const warm = new Set<T.BufferGeometry>()
    const prepare = vi.fn((geometry: T.BufferGeometry) => {
      if (warm.has(geometry)) return false
      warm.add(geometry)
      return true
    })
    update.prepare(prepare)
    expect(warm.size).toBe(1)
    for (const _ of initial) update.prepare(prepare)
    expect(warm).toEqual(new Set(initial.filter(m => m.visible && m.material !== depth).map(m => m.geometry)))
    prepare.mockClear()
    update.prepare(prepare)
    expect(prepare).not.toHaveBeenCalled()
    for (const mesh of initial) mesh.addEventListener('dispose', () => released.push(mesh))
    const disposed = vi.fn()
    for (const m of [land, depth, brush]) m.addEventListener('dispose', disposed)
    update(new T.Vector3(-11180, 75, -4650))
    const remaining = new Set(draws())
    const again = vi.fn(() => false)
    update.prepare(again)
    expect(again).toHaveBeenCalled()
    const gone = initial.filter(mesh => !remaining.has(mesh))
    expect(gone.length).toBeLessThan(initial.length)
    expect(new Set(gone.map(mesh => mesh.material))).toEqual(new Set([land, depth, brush]))
    expect(released.map(o => o.id).sort()).toEqual(gone.map(o => o.id).sort())
    expect(disposed).not.toHaveBeenCalled()
  } finally {
    clock.mockRestore()
    land.dispose()
    depth.dispose()
    brush.dispose()
  }
})

it('keeps one drawn brush layout across bare terrain, never retaining its plot data', () => {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  const land = new T.MeshBasicMaterial(), brush = new T.MeshBasicMaterial()
  const dry = () => { throw new Error('No water on this fixture') }
  const water = { addFromTerrain: () => null, flush() {}, add: dry, setVisible: dry, remove: dry, dispose() {} }
  const update = stream(scene, land, water, brush, () => {})
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  try {
    update(new T.Vector3(0, 20, 0))
    const meshes: T.Mesh[] = []
    scene.traverse(o => { if (o instanceof T.Mesh && o.material === brush && o.visible) meshes.push(o) })
    const [shadow, plot, other] = meshes
    const rendered = (m: T.Mesh, material: T.Material) =>
      m.onAfterRender({} as T.WebGLRenderer, scene, camera, m.geometry, material, new T.Group())
    rendered(shadow, land)
    rendered(plot, brush)
    rendered(other, brush)
    const retired = vi.fn()
    for (const m of [shadow, plot, other]) m.addEventListener('dispose', () => retired(m))
    const old = plot.geometry
    const released = vi.fn()
    old.addEventListener('dispose', released)
    update(new T.Vector3(-11180, 2300, -4650))
    expect(plot.parent).toBeNull()
    expect(released).toHaveBeenCalledTimes(1)
    expect(old.index).toBeNull()
    for (const a of Object.values(old.attributes)) expect(a.array.byteLength).toBe(0)
    expect(retired).toHaveBeenCalledTimes(2)
    expect(retired).not.toHaveBeenCalledWith(plot)
    update(new T.Vector3(-11180, 75, -4650))
    expect(plot.parent).not.toBeNull()
    expect(plot.geometry).not.toBe(old)
    expect(plot.geometry.index?.count).toBe(6)
    expect(plot.castShadow).toBe(true)
    expect(plot.material).toBe(brush)
    update(new T.Vector3(0, 2300, 0))
    expect(plot.parent).toBeNull()
    land.dispose()
    expect(retired).toHaveBeenCalledWith(plot)
    expect(retired).toHaveBeenCalledTimes(3)
  } finally {
    clock.mockRestore()
    land.dispose()
    brush.dispose()
  }
})
