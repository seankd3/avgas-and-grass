import { expect, it } from 'vitest'
import { bank, braidCenters } from '../../land'
import { smooth } from '../../math'
import { barFrame, barShore, braidAxis, braidMouth, braids } from './barSurface'

const spread = (z: number) =>
  smooth(braidAxis.rise[0], braidAxis.rise[1], z) * smooth(braidAxis.fall[1], braidAxis.fall[0], z)
const centre = (b: (typeof braids)[number], z: number) => {
  const swing = braidAxis.x + braidAxis.swing * Math.sin(z / braidAxis.period)
  return swing + (braidAxis.x - swing) * spread(z) + spread(z) * (b.offset + b.amp * Math.sin(z / b.period))
}

// The bar shader measures each bar from its own braid. Those edges must be
// the water edges land.ts gives the terrain, water mesh and ground batch.
it('follows the same three braids as the signed bank at Split Tail', () => {
  let checked = 0
  for (let z = 1000; z <= 9000; z += 37)
    for (let x = -9600; x <= -7800; x += 23) {
      const mouth = braidMouth.widen * smooth(braidMouth.start, braidMouth.end, z)
      const own = Math.min(...braids.map((b) => Math.abs(x - centre(b, z)) - b.half - mouth))
      // Only where the braids, not the lake or trunk, set the shore.
      if (Math.abs(own) > 150) continue
      expect(Math.abs(bank(x, z) - own), `${x}, ${z}`).toBeLessThan(0.01)
      checked++
    }
  expect(checked).toBeGreaterThan(1500)
})

// The shader picks the inside bank as the side whose sign times
// sin(z / period) is positive. Point bars must land on the side the
// channel actually curves toward, and the cut on the other.
it('puts each point bar on the inside of the bend', () => {
  let checked = 0
  expect(barFrame).toContain('float side = d<0. ? k.y : -k.y;')
  braids.forEach((b, i) => {
    // The shader's side is k.y west of the channel and -k.y east of it.
    const sides = { west: Math.sign(b.amp), east: -Math.sign(b.amp) }
    expect(barFrame).toContain(`vec4(${+(2 * Math.PI * b.period).toFixed(2)},${sides.west < 0 ? '(-1.0)' : '1.0'},`)
    for (let z = 2600; z <= 5000; z += 11) {
      const swing = Math.sin(z / b.period)
      if (Math.abs(swing) < 0.4) continue
      const curve = braidCenters(z + 5)[i] + braidCenters(z - 5)[i] - 2 * braidCenters(z)[i]
      expect(Math.sign(curve), `braid ${i} at ${z}`).toBe(Math.sign(sides.east * swing))
      checked++
    }
  })
  expect(checked).toBeGreaterThan(400)
})

it('measures every braid and keeps the nearest, with valid literals', () => {
  expect(barFrame.match(/float b\d = abs\(d\d\)/g)).toHaveLength(braids.length)
  expect(barFrame.match(/if\(b\d<bank\)/g)).toHaveLength(braids.length - 1)
  for (const glsl of [barFrame, barShore]) expect(glsl).not.toMatch(/NaN|undefined|Infinity|--|\+-/)
})
