import { expect, it } from 'vitest'
import { altitude, ice } from '../../land'
import { coverWidth, region, surveyWidth } from '../../worldsim'
import { flowBytes, loadOf, moraine, setLoad } from './flow'
import { icePieces } from './rocks'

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

it('lays rock on the ice where its stripes are, and nowhere off it', () => {
  const land = region!, cover = new Uint8Array(16 * coverWidth * coverWidth)
  cover.set(flowBytes(land), 12 * coverWidth * coverWidth)
  setLoad(loadOf(cover, land.left, land.top))
  let bare = 0, thick = 0, off = 0, stones = 0
  for (let x = -21000; x < 21000; x += 190) for (let z = -21000; z < 21000; z += 190) {
    const m = moraine(x, z, altitude(x, z))
    if (ice(x, z) < 0.5) off = Math.max(off, m)
    else if (m > 0.8) {
      thick++
      if (thick % 9 === 0) stones += icePieces(Math.floor(x / 16), Math.floor(z / 16), false).length
    } else if (m < 0.05) bare++
  }
  setLoad(undefined)
  expect(off).toBe(0)
  expect(thick).toBeGreaterThan(60)
  expect(bare).toBeGreaterThan(thick)
  expect(stones / Math.floor(thick / 9)).toBeGreaterThan(6)
})
