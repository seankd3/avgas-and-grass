// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { altitude, bank, strips } from '../land'
import { loadRegion } from '../worldsim'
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

  it('rushes beside the braided rivers at Otter Bar and Split Tail', () => {
    for (const name of ['Otter Bar', 'Split Tail']) {
      const heard = ambience(weather({}), autumn, standing(shore(name)))
      expect(heard.river).toBeGreaterThan(0.5)
      expect(heard.river).toBeLessThanOrEqual(1)
    }
    // Farther from the bank it fades: Otter Bar's strip lies about 165 m from the water.
    const near = riverNear(shore('Otter Bar').x, shore('Otter Bar').z, autumn)
    const far = riverNear(strip('Otter Bar').x, strip('Otter Bar').z, autumn)
    expect(far).toBeGreaterThan(0)
    expect(far).toBeLessThan(near / 3)
  })

  it('stays quiet beside calm water: lakes, frozen or not, and the open gulf', () => {
    for (const season of [summer, winter]) {
      expect(riverNear(shore('Loon Lake').x, shore('Loon Lake').z, season)).toBe(0)
      // Out on the lake itself, on the ice in winter.
      expect(bank(-8920, -4650)).toBeLessThan(0)
      expect(riverNear(-8920, -4650, season)).toBe(0)
      expect(riverNear(shore('Cape Seal').x, shore('Cape Seal').z, season)).toBe(0)
    }
  })

  it('runs loudest at breakup and quietest under winter ice', () => {
    const { x, z } = shore('Otter Bar')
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

  it('stays quiet beside surveyed alpine lakes and hears surveyed creeks continuously', async () => {
    await loadRegion(async (row, col) => gunzipSync(await readFile(`public/worldsim/${row}-${col}.bin`)))
    // Calm alpine lake near (-8290, -16120): no flowing water within 225 m.
    for (const season of [spring, summer, autumn, winter]) {
      expect(riverNear(-8290, -16120, season)).toBe(0)
      expect(riverNear(-8289, -16120, season)).toBe(0)
    }
    // Surveyed creek 36 m from (3067, -9350) near Needle Pass is audible in all four seasons.
    for (const season of [spring, summer, autumn, winter]) {
      expect(riverNear(3067, -9350, season)).toBeGreaterThan(0.05)
    }
    // Continuous response along the creek (no probe-ring step jump).
    let loudest = 0
    for (let x = 2700; x <= 3100; x += 5) {
      const left = riverNear(x - 0.001, -9160, autumn), right = riverNear(x + 0.001, -9160, autumn)
      expect(Math.abs(right - left)).toBeLessThan(0.001)
      loudest = Math.max(loudest, left)
    }
    expect(loudest).toBeGreaterThan(0.1)
    // Consistent reach and attenuation near (-7650.29, -15994): no abrupt dropout to zero across 2 mm.
    for (const season of [spring, summer, autumn, winter]) {
      const a = riverNear(-7650.292, -15994, season)
      const b = riverNear(-7650.29, -15994, season)
      expect(a).toBeGreaterThan(0.2)
      expect(Math.abs(b - a)).toBeLessThan(0.001)
    }
  })
})
