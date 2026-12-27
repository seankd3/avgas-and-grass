import { expect, it } from 'vitest'
import { coverWidth, surveyWidth } from '../../worldsim'
import { flowBytes } from './flow'

// A tongue that bends: ice in a ring about the north-west corner, falling as it goes round.
function bend() {
  const head = new Uint16Array(surveyWidth * surveyWidth), glacier = new Uint8Array(coverWidth * coverWidth)
  const from = 300, to = 380, last = 400
  for (let j = 0; j < last; j++) for (let i = 0; i < last; i++) {
    const r = Math.hypot(i, j)
    if (r > from && r < to) glacier[j * coverWidth + i] = 255
    head[2 * (j * surveyWidth + i)] = 10000 - 3000 * Math.atan2(j, i)
  }
  return { head, glacier, left: 0, top: 0 }
}

it('runs with the ice round a bend and carries its stripes along', () => {
  const bytes = flowBytes(bend())
  const at = (r: number, a: number) => 4 * (Math.round(r * Math.sin(a)) * coverWidth + Math.round(r * Math.cos(a)))
  let same = 0, across = 0
  for (let a = 0.4; a < 1.2; a += 0.05) for (let r = 318; r <= 362; r += 4) {
    const o = at(r, a)
    // Downhill is round the ring, whichever way that points here.
    expect((bytes[o + 1] - 127.5) / 127 * -Math.sin(a) + (bytes[o + 2] - 127.5) / 127 * Math.cos(a)).toBeGreaterThan(0.93)
    same += Math.abs(bytes[o] - bytes[at(r, a + 0.06)])
    across += Math.abs(bytes[o] - bytes[at(r + (r < 340 ? 12 : -12), a)])
  }
  expect(across).toBeGreaterThan(2 * same)
  // Nothing flows where there is no ice.
  expect([...bytes.subarray(at(200, 0.8), at(200, 0.8) + 4)]).toEqual([0, 128, 128, 128])
})
