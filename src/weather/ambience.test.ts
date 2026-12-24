import { nearest, sea, stream } from '../../tests/spots'
import { freshwaterKind, region, runoff } from '../worldsim'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { altitude, bank, strips } from '../land'
import { seasonModifiers } from '../wilderness/seasons'
import { ambience, gale, riverNear, type Cover } from './ambience'
import { Atmosphere, presets } from './atmosphere'

// The survey's creeks and lakes load from the world tiles in the browser; here a test can lay
// its own over the analytic land.
const survey = vi.hoisted(() => ({ kind: undefined as undefined | ((x: number, z: number) => 'lake' | 'stream' | undefined) }))
vi.mock('../worldsim', async (importOriginal) => {
  const real = await importOriginal<typeof import('../worldsim')>()
  return { ...real, freshwaterKind: (x: number, z: number) => (survey.kind ? survey.kind(x, z) : real.freshwaterKind(x, z)) }
})
beforeEach(() => {
  survey.kind = undefined
})

const summer = seasonModifiers('summer'),
  autumn = seasonModifiers('autumn'),
  winter = seasonModifiers('winter'),
  spring = seasonModifiers('spring-breakup')
const strip = (name: string) => strips.find((s) => s.name === name)!
// Walk down the shore distance field from a strip to within a few metres of its water.
function shore(name: string) {
  let { x, z } = strip(name)
  for (let i = 0; i < 200 && bank(x, z) > 6; i++) {
    const d = bank(x, z)
    const gx = bank(x + 2, z) - bank(x - 2, z),
      gz = bank(x, z + 2) - bank(x, z - 2),
      g = Math.hypot(gx, gz)
    x -= (gx / g) * Math.min(d - 4, 50)
    z -= (gz / g) * Math.min(d - 4, 50)
  }
  expect(Math.abs(bank(x, z))).toBeLessThan(8)
  return { x, z }
}
// Standing on the ground: eyes 1.7 m up.
const standing = ({ x, z }: { x: number; z: number }) => ({ x, y: altitude(x, z) + 1.7, z })
function weather(conditions: Partial<typeof presets.clear>) {
  const a = new Atmosphere()
  a.set({ ...presets.clear, ...conditions }, 0)
  return a
}
const finite = (o: Record<string, number>) => Object.values(o).every(Number.isFinite)

describe('ambience', () => {
  it('is silent on a dry, calm, clear day away from water', () => {
    const tundra = strip('Needle Pass')
    const heard = ambience(weather({}), autumn, standing(tundra))
    expect(heard).toEqual({ rain: 0, snow: 0, wind: 0, river: 0, altitudeAgl: expect.closeTo(1.7, 6) })
  })

  it('rushes beside a big river, less beside a creek, and fades with distance', () => {
    const big = stream(20000), small = nearest((x, z) => freshwaterKind(x, z) === 'stream' && runoff(x, z, true)!.area < 1500, 20)
    const loud = riverNear(big.x, big.z, autumn)
    expect(loud).toBeGreaterThan(0.6)
    expect(loud).toBeLessThanOrEqual(1)
    expect(riverNear(small.x, small.z, autumn)).toBeLessThan(loud)
    expect(riverNear(small.x, small.z, autumn)).toBeGreaterThan(0.2)
    const quiet = nearest((x, z) => !region!.hasFreshwater(x - 200, z - 200, 400, 0), 100, big)
    expect(riverNear(quiet.x, quiet.z, autumn)).toBe(0)
  })

  it('stays quiet out on calm water: the sea, and lakes frozen or not', () => {
    const still = nearest((x, z) => freshwaterKind(x, z) === 'lake' && [-160, 0, 160].every(u => [-160, 0, 160].every(v => freshwaterKind(x + u, z + v) !== 'stream')), 40)
    const gulf = sea(400)
    for (const season of [summer, winter]) expect(riverNear(gulf.x, gulf.z, season)).toBe(0)
    for (const season of [summer, winter]) expect(riverNear(still.x, still.z, season)).toBeLessThan(0.2)
  })

  it('runs loudest at breakup and quietest under winter ice', () => {
    const { x, z } = stream()
    const [s, a, w] = [spring, autumn, winter].map((season) => riverNear(x, z, season))
    expect(s).toBeGreaterThan(a)
    expect(a).toBeGreaterThan(w)
    expect(w).toBeGreaterThan(0)
    expect(riverNear(x, z, seasonModifiers('autumn', true))).toBeLessThan(a)
  })

  it('hears a surveyed creek close by but not a surveyed lake', () => {
    const { x, z } = strip('Needle Pass')
    survey.kind = (u) => (u > x + 10 && u < x + 20 ? 'stream' : undefined)
    const creek = riverNear(x, z, autumn)
    expect(creek).toBeGreaterThan(0.3)
    expect(creek).toBeLessThan(0.7)
    survey.kind = () => 'lake'
    expect(riverNear(x, z, autumn)).toBe(0)
  })

  it('measures the listener above the ground, never below it', () => {
    const { x, z } = shore('Otter Bar')
    const ground = altitude(x, z)
    expect(ambience(weather({}), autumn, { x, y: ground + 500, z }).altitudeAgl).toBeCloseTo(500, 6)
    expect(ambience(weather({}), autumn, { x, y: ground + 3000, z }).altitudeAgl).toBeCloseTo(3000, 6)
    // Eyes below the sampled ground on a graded strip or a dock's slope.
    expect(ambience(weather({}), autumn, { x, y: ground - 0.4, z }).altitudeAgl).toBe(0)
  })

  it('takes rain and snow from the cloud the listener is under, none above the tops', () => {
    const at = standing(strip('Spruce Creek'))
    const rain = ambience(weather({ ...presets.rain }), autumn, at)
    expect(rain.rain).toBeGreaterThan(0.6)
    expect(rain.snow).toBe(0)
    const above = ambience(weather({ ...presets.rain }), autumn, { ...at, y: at.y + 4000 })
    expect(above.rain).toBe(0)
    const snow = ambience(weather({ ...presets.snow }), winter, at)
    expect(snow.snow).toBeGreaterThan(0.6)
    expect(snow.rain).toBe(0)
  })

  it('scales the wind in the spruce against a gale', () => {
    const at = standing(strip('Spruce Creek'))
    const breeze = ambience(weather({ wx: 4 }), autumn, at).wind
    const blow = ambience(weather({ wx: gale }), autumn, at).wind
    expect(breeze).toBeGreaterThan(0)
    expect(blow).toBeGreaterThan(breeze)
    expect(blow).toBeLessThanOrEqual(1)
    expect(ambience(weather({ wx: 60, wz: 60, gust: 20 }), autumn, at).wind).toBe(1)
    // The crowns are what sing: the same wind whatever height it is heard from.
    expect(ambience(weather({ wx: 4 }), autumn, { ...at, y: at.y + 300 }).wind).toBeCloseTo(breeze, 9)
  })

  it('muffles the weather under the hangar roof and more inside a shelter', () => {
    const at = standing(shore('Otter Bar'))
    const storm = weather({ ...presets.rain, snow: 0.5 })
    const heard = (cover: Cover) => ({ ...ambience(storm, autumn, at, cover) })
    const [open, hangar, shelter] = (['open', 'hangar', 'shelter'] as const).map(heard)
    for (const key of ['rain', 'wind', 'river'] as const) {
      expect(open[key]).toBeGreaterThan(hangar[key])
      expect(hangar[key]).toBeGreaterThan(shelter[key])
      expect(shelter[key]).toBeGreaterThan(0)
    }
    expect(shelter.snow).toBe(0)
    expect(shelter.altitudeAgl).toBe(open.altitudeAgl)
  })

  it('stays finite with a broken listener or atmosphere', () => {
    expect(ambience(weather({ ...presets.rain }), autumn, { x: NaN, y: 10, z: 0 })).toEqual({
      rain: 0, snow: 0, wind: 0, river: 0, altitudeAgl: 0,
    })
    expect(finite(ambience(weather({}), autumn, { x: 0, y: Infinity, z: 0 }))).toBe(true)
    const broken = {
      time: NaN,
      sample: (_: unknown, out: { rain: number; snow: number }) => Object.assign(out, { rain: NaN, snow: Infinity }),
      windAt: (_x: number, _y: number, _z: number, _t: number | undefined, out: { set: (...v: number[]) => unknown }) =>
        out.set(NaN, NaN, NaN),
    } as unknown as Atmosphere
    const heard = ambience(broken, autumn, standing(strip('Spruce Creek')))
    expect(finite(heard)).toBe(true)
    for (const key of ['rain', 'snow', 'wind', 'river'] as const) {
      expect(heard[key]).toBeGreaterThanOrEqual(0)
      expect(heard[key]).toBeLessThanOrEqual(1)
    }
    expect(riverNear(NaN, 0, autumn)).toBe(0)
  })

  it('hears a creek without steps as the listener moves', () => {
    const { x, z } = stream()
    let loudest = 0
    for (let u = x - 200; u <= x + 200; u += 5) {
      const left = riverNear(u - 0.001, z, autumn), right = riverNear(u + 0.001, z, autumn)
      expect(Math.abs(left - right)).toBeLessThan(0.02)
      loudest = Math.max(loudest, left)
    }
    expect(loudest).toBeGreaterThan(0.4)
  })
})
