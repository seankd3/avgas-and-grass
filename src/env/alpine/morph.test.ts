import { expect, it } from 'vitest'
import { patch } from '../patch'
import { transition } from './morph'

it('grows the small tiles of a cliff from a parent whose own face leans off the grid', () => {
  let leaning = 0
  for (let x = 128; x < 288; x += 32) for (let z = -7200; z < -6944; z += 32) {
    const parent = patch(x, z, 32), coarse = parent.getAttribute('position')
    if (Math.abs(coarse.getX(1) - coarse.getX(0) - 2) > 0.5) leaning++
    for (const left of [0, 1] as const) for (const top of [0, 1] as const) {
      const child = patch(x + 16 * left, z + 16 * top, 16), own = child.getAttribute('position').array.slice()
      transition(parent, child, { size: 32, left, top })(0.5)
      const p = child.getAttribute('position').array
      let far = 0
      for (let k = 0; k < p.length; k++) far = Math.max(far, Number.isFinite(p[k]) ? Math.abs(p[k] - own[k]) : Infinity)
      expect(far, `${x} ${z} ${left} ${top}`).toBeLessThan(30)
    }
  }
  // Or it would prove nothing.
  expect(leaning).toBeGreaterThan(3)
})
