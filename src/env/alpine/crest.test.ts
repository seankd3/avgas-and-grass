import { expect, it } from 'vitest'
import { patch, row } from '../patch'
import { connectCrests } from './crest'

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
