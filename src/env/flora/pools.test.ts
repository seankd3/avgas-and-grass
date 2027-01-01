import { expect, it } from 'vitest'
import { altitude, ecology, setCloseRelief, surveyAltitude } from '../../land'
import { species } from '../boughs'
import { groundBatch } from '../groundBatch'
import { plant } from '../plant'
import { surfaceNoise } from '../weather'
import { fieldAt, pool } from './pools'

it('reads the very noise the ground shader draws bog pools with', () => {
  const bytes = surfaceNoise().image.data as Uint8Array
  for (let k = 0; k < 400; k++) {
    const i = k * 197 % 512, j = k * 331 % 512
    expect(Math.abs(255 * fieldAt((i + .5) / 512 - 3, (j + .5) / 512 + 7) - bytes[4 * (j * 512 + i) + 2])).toBeLessThan(1.01)
  }
})

it('finds water in the hollows of the bog short of Last Light, and none on a dry slope', () => {
  let wet = 0, all = 0
  for (let x = -19100; x < -18700; x += 4) for (let z = 3950; z < 4350; z += 4) {
    const e = ecology(x, z)
    if (!e) continue
    const y = altitude(x, z), grade = Math.hypot(altitude(x + 2, z) - y, altitude(x, z + 2) - y) / 2
    all++
    if (pool(x, z, y, grade, { ...e, canopy: 0 }) > .4) wet++
    expect(pool(x, z, y, .3, e)).toBe(0)
  }
  expect(wet / all).toBeGreaterThan(.01)
  expect(wet / all).toBeLessThan(.7)
})

it('leaves bog ponds to the water: no living tree stands in one', () => {
  let trees = 0, water = 0
  for (let i = 0; i < 8; i++) for (let j = -9; j < 2; j++) for (const t of plant(i, j)) {
    const e = ecology(t.x, t.z)
    if (!e) continue
    trees++
    const grade = Math.hypot(surveyAltitude(t.x + 2, t.z) - t.y, surveyAltitude(t.x, t.z + 2) - t.y) / 2
    if (t.id < species.snag.start && pool(t.x, t.z, t.y, grade, e) > .5) water++
  }
  expect(trees).toBeGreaterThan(1000)
  expect(water / trees).toBeLessThan(.002)
  // The page knows bumps underfoot that no worker does. Both must plant the same trees.
  const before = plant(2, -6).length
  setCloseRelief(() => .4)
  const after = plant(2, -6).length
  setCloseRelief(undefined)
  expect(after).toBe(before)
})

it('lays no bush, log or stone out on a bog pond', () => {
  let water = 0, all = 0, afloat = 0
  for (const x of [512, 640]) for (const z of [-1280, -1152]) {
    for (let u = x; u < x + 128; u += 4) for (let v = z; v < z + 128; v += 4) if (pondAt(u, v) > .9) water++
    const at = groundBatch(x, z, 128)!.getAttribute('position')
    all += at.count
    for (let k = 0; k < at.count; k++) {
      const u = at.getX(k), v = at.getZ(k)
      if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].every(([a, b]) => pondAt(u + a, v + b) > .9)) afloat++
    }
  }
  expect(water).toBeGreaterThan(200)
  expect(all).toBeGreaterThan(10000)
  // A bough may lean out from the shore, and a stone may stand on an islet.
  expect(afloat / all).toBeLessThan(.002)
})
function pondAt(x: number, z: number) {
  const e = ecology(x, z), y = altitude(x, z)
  return e ? pool(x, z, y, Math.hypot(altitude(x + 2, z) - y, altitude(x, z + 2) - y) / 2, e) : 0
}
