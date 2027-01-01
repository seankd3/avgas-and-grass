import { expect, it } from 'vitest'
import { coverWidth } from '../worldsim'
import { sweeps } from './landShade'

// The passes as the card runs them, along one row of texels with the light at its far end.
function shade(heights: number[], climb: number) {
  const cell = 20, last = heights.length - 1
  let crest = heights.map((_, i) => (i < last ? heights[i + 1] - cell * climb : -4000))
  for (let k = 0; k < sweeps(climb) - 1; k++) {
    const jump = 2 ** k, before = crest
    crest = before.map((c, i) => Math.max(c, i + jump <= last ? before[i + jump] - jump * cell * climb : -4000))
  }
  return crest
}

it('finds every crest between the ground and a low sun, however thin or far', () => {
  for (const climb of [.012, .05, .3, 2]) for (const at of [3, 700, 1613]) {
    const heights = Array.from({ length: coverWidth }, (_, i) => 40 * Math.sin(i / 60))
    heights[at] = 2900
    const crest = shade(heights, climb)
    for (let i = 0; i < at; i += 97) {
      let highest = -4000
      for (let j = i + 1; j < heights.length; j++) highest = Math.max(highest, heights[j] - (j - i) * 20 * climb)
      // Beyond the last pass only ground too low to matter is left out.
      if (highest > -100) expect(crest[i]).toBeCloseTo(highest, 6)
    }
  }
})
