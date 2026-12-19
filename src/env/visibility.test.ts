import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { reflectLayer } from '../render/reflection'
import { stream } from './tiles'
import { crownGeometry } from './crowns'
import { crownsMaterial } from './forest'
import { fixedTilePool } from './geometryPool'

it('bounds active terrain including skirts, canopy lift, growth, swaps and moving crests', () => {
  const pool = fixedTilePool(new T.MeshBasicMaterial(), 3, 3, [['position', 3]], 1, 11)
  const tile = (x: number, y: number) => new Float32Array([x, -50, 0, x + 10, y, 0, x, 0, 10])
  const indices = new Uint16Array([0, 1, 2])
  const a = pool.add({ position: tile(-500, 100) }, indices)
  const b = pool.add({ position: tile(900, 25) }, indices, false)
  const includes = (x: number, y: number) => {
    pool.flush()
    return pool.mesh.geometry.boundingSphere!.containsPoint(new T.Vector3(x, y, 0))
  }
  expect(includes(-500, -50)).toBe(true)
  expect(includes(-490, 111)).toBe(true)
  expect(includes(900, 0)).toBe(false)
  pool.setVisible(b, true)
  expect(includes(900, 0)).toBe(true)
  pool.remove(a)
  expect(includes(-500, 0)).toBe(false)
  pool.writeAttr(b, 'position', tile(900, 400))
  expect(includes(910, 411)).toBe(true)
  pool.remove(b)
  pool.flush()
  expect(pool.mesh.visible).toBe(false)
  pool.dispose()
})

it('skips only fully clipped sprays and restores the shared range for the next camera or stand', () => {
  const cards = crownGeometry()
  const mat = crownsMaterial(new T.Texture(), { value: 0 }, { value: 0 })
  const stand = new T.InstancedMesh(cards, mat, 1)
  stand.boundingSphere = new T.Sphere(new T.Vector3(200, 0, 0), 40)
  const camera = new T.PerspectiveCamera()
  function draw(x: number) {
    camera.position.x = x
    camera.updateMatrixWorld()
    mat.onBeforeRender({} as T.WebGLRenderer, new T.Scene(), camera, cards, stand, {} as T.Group)
    return Math.min(cards.drawRange.count, cards.index!.count)
  }
  expect(draw(-50)).toBe(6)
  expect(draw(0)).toBe(24)
  expect(draw(-8)).toBe(24)
  expect(draw(-50)).toBe(6)
  stand.matrixWorld.makeTranslation(-200, 0, 0)
  expect(draw(-50)).toBe(24)
})

it('shares the live terrain buffers with the nearby depth pass as the camera moves', () => {
  const scene = new T.Scene()
  const land = new T.MeshLambertMaterial()
  const brush = new T.MeshBasicMaterial()
  const water = { addFromTerrain: () => null, flush() {} } as unknown as Parameters<typeof stream>[2]
  const update = stream(scene, land, water, brush, () => {})
  // Stop after the compulsory foreground instead of building the entire valley.
  let now = 0
  const time = vi.spyOn(performance, 'now').mockImplementation(() => now += 10)
  try {
    const active = () => scene.children.filter((o): o is T.Mesh =>
      o instanceof T.Mesh && o.material === land && o.visible)
    const survey = (z: number) => {
      update(new T.Vector3(0, 400, z))
      return active().map(mesh => {
        const depth = mesh.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
        expect(depth.geometry).toBe(mesh.geometry)
        expect(depth.renderOrder).toBeLessThan(1)
        expect(depth.layers.isEnabled(0)).toBe(true)
        expect(depth.layers.isEnabled(reflectLayer)).toBe(false)
        expect(depth.visible).toBe(mesh.renderOrder < 1.15)
        return depth
      })
    }
    const initial = survey(0).filter(o => o.visible)
    expect(initial.length).toBeGreaterThan(0)
    const material = initial[0].material
    expect(material.colorWrite).toBe(false)
    expect(material.depthWrite).toBe(true)
    expect(material.fog).toBe(false)
    expect(material.polygonOffset).toBe(true)
    expect(material.polygonOffsetUnits).toBeGreaterThan(0)
    expect(material.polygonOffsetFactor).toBeGreaterThan(0)
    const dispose = vi.spyOn(material, 'dispose')
    const moved = survey(-6000)
    expect(moved.length).toBeGreaterThan(0)
    expect(moved.every(o => o.material === material)).toBe(true)
    expect(initial.every(o => !o.visible || !moved.includes(o))).toBe(true)
    land.dispose()
    expect(active()).toHaveLength(0)
    expect(dispose).toHaveBeenCalledTimes(1)
  } finally {
    time.mockRestore()
    land.dispose()
    brush.dispose()
  }
})
