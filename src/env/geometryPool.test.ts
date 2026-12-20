import { type BufferAttribute, Mesh, MeshBasicMaterial } from 'three'
import { expect, it } from 'vitest'
import { fixedTilePool, mergedGeometryPool } from './geometryPool'

it('merges pending tile uploads across frames in either order without losing a skipped slot', () => {
  const mat = new MeshBasicMaterial()
  const pool = fixedTilePool(mat, 2, 2, [['position', 3]], 5)
  const handles = Array.from({ length: 5 }, () =>
    pool.add({ position: new Float32Array(6) }, new Uint16Array([0, 1])))
  pool.flush()
  const attr = pool.mesh.geometry.getAttribute('position') as BufferAttribute
  expect(attr.updateRanges).toEqual([{ start: 0, count: 30 }])
  attr.clearUpdateRanges()
  for (const i of [3, 1, 4, 1]) {
    pool.writeAttr(handles[i], 'position', new Float32Array(6).fill(i))
    pool.flush()
  }
  expect(attr.updateRanges).toEqual([{ start: 6, count: 6 }, { start: 18, count: 12 }])
  pool.writeAttr(handles[2], 'position', new Float32Array(6).fill(2))
  pool.flush()
  expect(attr.updateRanges).toEqual([{ start: 6, count: 24 }])
  expect(pool.readAttr(handles[4], 'position')[5]).toBe(4)
  pool.dispose()
  mat.dispose()
})

it('preserves the two water phases and rebases cached indices after compaction', () => {
  const pool = mergedGeometryPool([['position', 3]], true, 16)
  const obj = new Mesh(pool.geometry, new MeshBasicMaterial())
  function chunk(count: number) {
    return pool.add({position: new Float32Array(count * 3)}, new Uint16Array([2, 1, 0, 1, 3, 2]), true, 3)
  }
  const a = chunk(15), b = chunk(4), c = chunk(4)
  const indices = () => {
    pool.flush(obj)
    return Array.from(obj.geometry.index!.array.slice(0, obj.geometry.drawRange.count))
  }
  expect(indices().slice(0, 9)).toEqual([2, 1, 0, 17, 16, 15, 21, 20, 19])
  pool.setVisible(b, false)
  expect(indices()).toEqual([2, 1, 0, 21, 20, 19, 1, 3, 2, 20, 22, 21])
  pool.remove(a)
  pool.setVisible(b, true)
  expect(indices()).toEqual([2, 1, 0, 6, 5, 4, 1, 3, 2, 5, 7, 6])
  pool.setVisible(c, false)
  expect(indices()).toEqual([2, 1, 0, 1, 3, 2])
  pool.dispose(obj)
  obj.material.dispose()
})
