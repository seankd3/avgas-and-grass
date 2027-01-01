import { expect, it } from 'vitest'
import survey from '../survey.json'
import { layout } from './bridges'

it('keep every deck and ramp above the ground, and bring each ramp down on it', () => {
  for (const b of survey.bridges) {
    const { ground, ramps } = layout(b), at = `bridge at ${b.x}, ${b.z}`
    for (let z = -b.span / 2; z <= b.span / 2; z += 0.7) for (const x of [-b.half, 0, b.half]) expect(ground(x, z), at).toBeLessThan(0)
    for (const { path } of ramps) {
      expect(Math.abs(path[0].x) + Math.abs(path[0].y)).toBe(0)
      for (const { x, y, z, turn, roll } of path) for (const d of [-b.half, 0, b.half])
        expect(ground(x + d * Math.cos(turn), z - d * Math.sin(turn)), at).toBeLessThan(y + d * roll)
      const foot = path.at(-1)!
      for (const d of [-b.half, 0, b.half]) expect(foot.y + d * foot.roll - ground(foot.x + d, foot.z), at).toBeLessThan(0.6)
    }
  }
})
