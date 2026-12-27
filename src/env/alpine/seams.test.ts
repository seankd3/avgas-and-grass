import { expect, it } from 'vitest'
import { patch, row } from '../patch'

it('joins tiles of one size and the next on a broken wall, ledges and all', () => {
  const made = new Map<string, ReturnType<typeof at>>(), last = row - 1
  const at = (x: number, z: number, size: number) => patch(x, z, size).getAttribute('position')
  const tile = (x: number, z: number, size: number) => {
    const key = `${x} ${z} ${size}`, old = made.get(key) ?? at(x, z, size)
    made.set(key, old)
    return old
  }
  let gap = 0, moved = 0
  const meet = (a: ReturnType<typeof at>, p: number, b: ReturnType<typeof at>, q: number) => {
    gap = Math.max(gap, Math.hypot(a.getX(p) - b.getX(q), a.getY(p) - b.getY(q), a.getZ(p) - b.getZ(q)))
  }
  // A wall behind home with a snowy ledge a few metres deep.
  for (const s of [4, 8, 16, 32]) for (let x = 768; x < 800; x += s) for (let z = -5696; z < -5664; z += s) {
    const b = tile(x, z, s)
    for (let j = 0; j < row; j++) {
      meet(tile(x - s, z, s), j * row + last, b, j * row)
      meet(tile(x, z - s, s), last * row + j, b, j)
      moved = Math.max(moved, Math.abs(b.getX(j) - x - (j * s) / last))
    }
    if (x % (2 * s) || z % (2 * s)) continue
    for (let j = 0; j < row; j += 2) {
      meet(tile(x - 2 * s, z, 2 * s), (j / 2) * row + last, b, j * row)
      meet(tile(x, z - 2 * s, 2 * s), last * row + j / 2, b, j)
    }
  }
  expect(moved).toBeGreaterThan(1)
  expect(gap).toBeLessThan(0.01)
}, 120000)
