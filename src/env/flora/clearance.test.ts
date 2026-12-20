import { afterEach, expect, it, vi } from 'vitest'
import * as land from '../../land'
import * as survey from '../../worldsim'
import { dryPlant } from './clearance'

afterEach(() => vi.restoreAllMocks())

it('reuses a dry bank sample without bypassing the freshwater margin', () => {
  const x = 62, z = -1940
  const root = { x, z, shore: land.bank(x, z) }
  const tidal = vi.spyOn(land, 'bank')
  const fresh = vi.spyOn(survey, 'signedInland')
  for (const depth of [-.1, -.001001, -.001, 0, .1]) {
    fresh.mockReturnValue(depth)
    expect(dryPlant(x + .3, z + .4, root)).toBe(depth < -.001)
  }
  expect(tidal).not.toHaveBeenCalled()
  expect(fresh).toHaveBeenCalledWith(Math.fround(x + .3), Math.fround(z + .4))
  dryPlant(x + .3, z + .4)
  expect(tidal).toHaveBeenCalledOnce()
})

it('matches full vertex probes through the bends, bars, channel boundaries and both banks', () => {
  for (const z of [-3510, -3500, -3499, -2324, -2221, -1860, -173, 0, 208, 3499, 3500, 3510]) {
    for (const side of [-1, 1]) {
      const x = Math.fround(land.river(z) + side * (land.waterWidth(z) + 4))
      const root = { x, z, shore: land.bank(x, z) }
      for (const dz of [-3.6, -.25, 0, .25, 3.6]) {
        const v = z + dz
        for (const gap of [-.1, .00099, .001, .00101, .4, 4]) {
          const u = land.river(v) + side * (land.waterWidth(v) + gap)
          expect(dryPlant(u, v, root)).toBe(dryPlant(u, v))
        }
      }
    }
  }
})

it('keeps the full tidal check at the survey branch and valley limits', () => {
  const tidal = vi.spyOn(land, 'bank')
  for (const [x, z, dx, dz] of [[2499, 0, 1, 0], [-2500, 0, 1, 0], [0, -3499, 0, -1], [0, 3500, 0, -1]]) {
    const root = { x, z, shore: land.bank(x, z) }
    tidal.mockClear()
    dryPlant(x + dx, z + dz, root)
    expect(tidal).toHaveBeenCalledOnce()
  }
})
