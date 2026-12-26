import { expect, it } from 'vitest'
import { altitude } from '../../land'
import { cliffFace } from './cliff'

const slope = (x: number, z: number) =>
  Math.hypot(altitude(x + 2, z) - altitude(x - 2, z), altitude(x, z + 2) - altitude(x, z - 2)) / 4

it('leans rock out over a drop, and all but never over ground someone can stand on', () => {
  let leaning = 0, covered = 0
  for (let x = -5400; x < -1400; x += 23) for (let z = -5400; z < -1400; z += 23) {
    if (slope(x, z) < 1) continue
    const y = altitude(x, z), face = cliffFace(x, y, z)
    if (!face || Math.hypot(face.x - x, face.z - z) < 1) continue
    leaning++
    // The rock hangs over a walkable place by more than a step.
    if (slope(face.x, face.z) < 0.8 && face.y - altitude(face.x, face.z) > 1.5) covered++
  }
  expect(leaning).toBeGreaterThan(100)
  expect(covered / leaning).toBeLessThan(0.006)
})
