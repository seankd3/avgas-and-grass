import { expect, it } from 'vitest'
import { glsl } from '../../../tests/glsl'
import { snowRelief } from './ice'

const { snowFluting, slopeMatch, snowBank } = glsl(snowRelief)

it('keeps gullies on steep snow and fades them out when a pixel covers a whole channel', () => {
  expect(snowFluting(0, .63, 1)).toBe(0)
  expect(snowFluting(1, 1, 1)).toBe(0)
  expect(snowFluting(.5, .63, 1)).toBe(.5)
  const hillside = snowFluting(1, .86, 1)
  expect(hillside).toBeGreaterThan(0)
  expect(hillside).toBeLessThan(1)
  expect(snowFluting(1, .86, 24)).toBeCloseTo(hillside / 2)
  expect(snowFluting(1, .63, 36)).toBe(0)
})

it('rejects directions from the far side of a ridge and flat cell centres', () => {
  const down = [.6, .8]
  expect(slopeMatch(down, down, .52)).toBe(1)
  expect(slopeMatch([-.6, -.8], down, .52)).toBe(0)
  expect(slopeMatch([.8, -.6], down, .52)).toBe(0)
  expect(slopeMatch([0, 0], down, 0)).toBe(0)
  expect(slopeMatch(down, down, .2)).toBeCloseTo(.5)
})

it('turns both banks toward the shaded floor as the fall line rotates', () => {
  for (const [x, z] of [[0, 1], [-1, 0], [.6, -.8]]) {
    const bank = (r: number, g: number, b: number) => snowBank([r, g, b, .5], [x, z], .15)
    const left = bank(.25, .5, .4), right = bank(.75, .5, .4)
    expect(left[0] * z - left[1] * x).toBeCloseTo(.25)
    expect(right[0] * z - right[1] * x).toBeCloseTo(-.25)
    expect(left[0] * x + left[1] * z).toBeCloseTo(0)
    const along = bank(.5, .75, .6)
    expect(along[0] * x + along[1] * z).toBeCloseTo(-.25 * .15)
    expect(along[2]).toBe(0)
    expect(left[2]).toBeGreaterThan(0)
    expect(left[2]).toBeLessThan(bank(.5, .5, .25)[2])
  }
})
