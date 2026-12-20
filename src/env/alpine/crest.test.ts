import { expect, it } from 'vitest'
import { cells, count, patch, patchIndices, row } from '../patch'
import { connectCrests, crestIndices, followCrests, recoverSummits } from './crest'

it('joins a high diagonal without moving samples or mutating the shared tile lattice', () => {
  const tile = patch(0, 0, 32)
  const original = tile.getIndex()!
  const position = tile.getAttribute('position')
  const pad = tile.getAttribute('airfield')
  position.setY(0, 1310)
  position.setY(1, 1315)
  position.setY(row, 1314)
  position.setY(row + 1, 1311)
  // The landing bench takes precedence even over a sharp local ridge.
  connectCrests(tile, 32)
  expect(tile.getIndex()).toBe(original)
  pad.array.fill(0)
  const samples = position.array.slice()
  connectCrests(tile, 32)
  expect(tile.getIndex()!.array.slice(0, 6)).toEqual(new Uint16Array([0, row, 1, row, row + 1, 1]))
  expect(original.array.slice(0, 6)).toEqual(new Uint16Array([0, row, row + 1, 0, row + 1, 1]))
  expect(position.array).toEqual(samples)
  expect(tile.getIndex()!.count).toBe(original.count)
  tile.dispose()
})

it('keeps the two fine edges on the parent crease in every quadrant of a splitting tile', () => {
  const ridge = (x: number, z: number) => {
    const pos = new Float32Array(count * 3)
    const k = z * row + x
    pos[3 * (k + 1) + 1] = 1723
    pos[3 * (k + row) + 1] = 1752
    return crestIndices(pos, [], patchIndices, 4096)!
  }
  const original = patchIndices.slice()
  for (const east of [false, true]) {
    for (const south of [false, true]) {
      const parent = ridge(east ? cells / 2 : 0, south ? cells / 2 : 0)
      const child = followCrests(parent, patchIndices, east, south)
      const expected = ridge(1, 0)
      expected.set(ridge(0, 1).subarray(cells * 6, cells * 6 + 6), cells * 6)
      expect(child).toEqual(expected)
    }
  }
  expect(followCrests(patchIndices, ridge(0, 0), false, false)).toEqual(original)
  expect(followCrests(patchIndices, ridge(0, 1), false, false)).toEqual(ridge(0, 1))
  expect(patchIndices).toEqual(original)
})

it('recovers only the missing coarse summit and leaves the rim and other corners untouched', () => {
  const pos = new Float32Array(count * 3)
  const k = 3 * (8 * row + 6)
  pos.set([1536, 2706, -22528], k)
  pos.set([1792, 2665, -22272], k + 3 * (row + 1))
  pos.set([0, 2700, -24576], 0)
  pos.set([256, 2650, -24320], 3 * (row + 1))
  const expected = pos.slice()
  expected[k + 1] = 2758
  recoverSummits(pos, 4096, (x, z) => {
    expect([x, z]).toEqual([1664, -22400])
    return 2758
  })
  expect(pos).toEqual(expected)
})
