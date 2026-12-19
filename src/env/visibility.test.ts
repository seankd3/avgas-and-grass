import * as T from 'three'
import { expect, it } from 'vitest'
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
