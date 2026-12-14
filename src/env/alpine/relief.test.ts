import { expect, it } from 'vitest'
import { patch, row } from '../patch'
import { connectCrests } from './crest'
import { ridgeMap, rootSize } from './horizon'
import { transition } from './morph'

it('stores shared root heights once across negative coordinates and ignores skirts', () => {
  const { map, record } = ridgeMap()
  const west = patch(-rootSize, -rootSize, rootSize)
  const pos = west.getAttribute('position')
  pos.setY(row * row - 1, 1600)
  pos.setY(row * row - 2, 800)
  pos.setY(row * row - row - 1, 480)
  record(west)
  const data = map.image.data!
  expect(data[0]).toBe(100)
  expect(data[255]).toBe(50)
  expect(data[255 * 256]).toBe(30)
  const version = map.version
  record(west)
  expect(map.version).toBe(version)
  map.dispose()
})

it('follows the parent diagonal, keeps the skirt attached and restores the fine grid exactly', () => {
  const parent = patch(-1024, 0, 512)
  const child = patch(-1024, 0, 256)
  const p = parent.getAttribute('position')
  const c = child.getAttribute('position')
  const n = child.getAttribute('normal')
  p.setY(0, 990)
  p.setY(1, 1030)
  p.setY(row, 1010)
  p.setY(row + 1, 980)
  connectCrests(parent, 512)
  c.setY(row + 1, 1100)
  c.setY(1, 1060)
  c.setY(row * row + 1, 1020)
  c.setY(row, 0)
  const before = c.array.slice(), normals = n.array.slice()
  const morph = transition(parent, child)
  morph(.5)
  expect(c.getY(row + 1)).toBe(1060)
  morph(1)
  expect(c.getY(row + 1)).toBe(1020)
  expect(c.getY(1)).toBe(1010)
  expect(c.getY(row * row + 1)).toBe(970)
  expect(c.getY(row)).toBe(0)
  morph(.34)
  morph(0)
  expect(c.array).toEqual(before)
  expect(n.array).toEqual(normals)
})
