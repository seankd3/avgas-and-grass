import * as T from 'three'
import { describe, expect, test, vi } from 'vitest'
import { createMachines, type Weather } from '../build/machines'
import { blueprint, emptyField, place, remember, toWorld, type FieldState } from '../build/state'
import { breath } from './breath'
import { body, coldHarm, cues, effort, type Exposure, fresh, healing, heatFlows, readSurvival, rested, sheltered, stepSurvival, type Survival, warmth } from './survival'

const open = (over: Partial<Exposure> = {}): Exposure => ({
  airTempC: 5, windMs: 0, rain: 0, snow: 0, immersion: 0, waterTempC: 4, radiantWm2: 0, activity: 0, ...over,
})
function hold(s: Survival, e: Exposure | ((s: Survival) => Exposure), seconds: number, dt = 0.5) {
  for (let t = 0; t < seconds; t += dt) s = stepSurvival(s, typeof e === 'function' ? e(s) : e, dt)
  return s
}

describe('the body against the weather', () => {
  test('wading soaks the clothing in seconds and rain in minutes; a dry pilot stays dry', () => {
    expect(hold(fresh(), open({ immersion: 0.5 }), 30).wetness).toBeGreaterThan(0.9)
    const rained = hold(fresh(), open({ rain: 1 }), 180)
    expect(rained.wetness).toBeGreaterThan(0.3)
    expect(rained.wetness).toBeLessThan(0.6)
    expect(hold(fresh(), open(), 600).wetness).toBe(0)
  })

  test('freezing wind chills; still mild air does not; wet clothing in the wind is far worse', () => {
    const calm = hold(fresh(), open({ airTempC: 12 }), 600)
    expect(calm.chill).toBeLessThan(0.1)
    expect(calm.coreTempC).toBeCloseTo(37, 1)
    const windy = hold(fresh(), open({ airTempC: -20, windMs: 10 }), 600)
    expect(windy.chill).toBeGreaterThan(0.35)
    const soaked = hold({ ...fresh(), wetness: 1 }, open({ airTempC: -20, windMs: 10 }), 600)
    expect(soaked.chill).toBeGreaterThan(windy.chill)
    expect(soaked.coreTempC).toBeLessThan(windy.coreTempC - 0.3)
    // The flows themselves: wetting the cloth multiplies the heat lost through it.
    expect(heatFlows({ ...fresh(), wetness: 1 }, open({ airTempC: -20, windMs: 10 })).dry).toBeGreaterThan(2 * heatFlows(fresh(), open({ airTempC: -20, windMs: 10 })).dry)
    // A long, wet, windy exposure is hypothermia: the core falls past where the frost closes in.
    const lost = hold({ ...fresh(), wetness: 1 }, open({ airTempC: -25, windMs: 12, snow: 1 }), 3600)
    expect(lost.coreTempC).toBeLessThan(35)
    expect(cues(lost, { airTempC: -25, radiantWm2: 0 }).frost).toBeGreaterThan(0.5)
    expect(cues(lost, { airTempC: -25, radiantWm2: 0 }).shiver).toBeGreaterThan(0.8)
  })

  test('cold breath shows below freezing, and only the cold sets off a shiver', () => {
    expect(cues(fresh(), { airTempC: 20, radiantWm2: 0 })).toMatchObject({ breath: 0, shiver: 0, frost: 0 })
    expect(cues(fresh(), { airTempC: -15, radiantWm2: 0 }).breath).toBeGreaterThan(0.5)
  })

  test('snapshots survive a round trip; nonsense does not', () => {
    const s = hold(fresh(), open({ immersion: 0.4, airTempC: -5 }), 20)
    expect(readSurvival(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(readSurvival({ wetness: 2, chill: 0, coreTempC: 37 })).toBeUndefined()
    expect(readSurvival(null)).toBeUndefined()
  })
})

describe('the work of getting about', () => {
  const winded = (s: Survival) => cues(s, { airTempC: 20, radiantWm2: 0 }).winded

  test('a brisk walk on the flat is sustainable; running, hauling, climbing and wading are not', () => {
    expect(effort(0)).toBe(0)
    expect(effort(1)).toBe(1)
    expect(effort(1, 20)).toBeGreaterThan(effort(1))
    expect(effort(0, 40)).toBeGreaterThan(0) // a load costs even standing
    expect(effort(1, 0, 0.15)).toBeGreaterThan(1.4)
    expect(effort(1, 0, 0, 0.5)).toBe(2)
    const walked = hold(fresh(), open({ airTempC: 18, activity: effort(1) }), 600)
    expect(walked.exertion).toBeLessThan(0.35)
    expect(winded(walked)).toBe(0)
    const ran = hold(fresh(), open({ airTempC: 18, activity: effort(1.6) }), 120)
    expect(ran.exertion).toBeGreaterThan(0.7)
    // Hauling a heavy load at the pace it allows, uphill, winds the pilot too.
    expect(hold(fresh(), open({ airTempC: 18, activity: effort(0.5, 40, 0.12) }), 180).exertion).toBeGreaterThan(0.6)
    expect(hold(fresh(), open({ airTempC: 18, activity: effort(0.7, 0, 0, 0.5) }), 180).exertion).toBeGreaterThan(0.6)
  })

  test('winded legs are heavy, not stopped, and rest gives the breath back', () => {
    const spent: Survival = { ...fresh(), exertion: 1 }
    const c = cues(spent, { airTempC: 18, radiantWm2: 0 })
    expect(c.winded).toBe(1)
    expect(c.sprint).toBe(0)
    expect(c.pace).toBeGreaterThan(0.75)
    expect(c.pace).toBeLessThan(0.9)
    expect(c.breathRate).toBeGreaterThan(35)
    // Partly winded, the legs fade smoothly.
    const half = cues({ ...fresh(), exertion: 0.7 }, { airTempC: 18, radiantWm2: 0 })
    expect(half.pace).toBeGreaterThan(c.pace)
    expect(half.pace).toBeLessThan(1)
    expect(half.sprint).toBeGreaterThan(0)
    expect(half.sprint).toBeLessThan(1)
    // Standing still in mild air pays most of it back within a minute.
    expect(hold(spent, open({ airTempC: 18 }), 60).exertion).toBeLessThan(0.1)
    // Sitting in the warm cabin too.
    expect(hold(spent, sheltered(20), 60).exertion).toBeLessThan(0.1)
    // A pilot fighting the cold gets it back more slowly.
    const cold: Survival = { ...spent, chill: 0.9, coreTempC: 35.2 }
    expect(hold(cold, open({ airTempC: -25, windMs: 8 }), 60).exertion).toBeGreaterThan(0.25)
  })

  test('hard work warms the body, during and for a while after', () => {
    const cold = open({ airTempC: -20, windMs: 6 })
    const flows = heatFlows(fresh(), cold)
    expect(heatFlows(fresh(), { ...cold, activity: 1.6 }).metabolic).toBeGreaterThan(flows.metabolic + 300)
    expect(heatFlows({ ...fresh(), exertion: 1 }, cold).metabolic).toBeCloseTo(flows.metabolic + body.afterW, 5)
    const stood = hold(fresh(), cold, 900)
    const worked = hold(fresh(), { ...cold, activity: 1.4 }, 900)
    expect(worked.chill).toBeLessThan(stood.chill - 0.1)
    expect(worked.coreTempC).toBeGreaterThan(stood.coreTempC)
  })

  test('the breath shows the work: faster and deeper, bigger clouds in cold air', () => {
    const still = cues(fresh(), { airTempC: -15, radiantWm2: 0 })
    const working = cues({ ...fresh(), exertion: 0.8 }, { airTempC: -15, radiantWm2: 0, activity: 1.4 })
    expect(still.breathRate).toBeCloseTo(16, 5)
    expect(working.breathRate).toBeGreaterThan(still.breathRate * 2)
    expect(working.heave).toBeGreaterThan(still.heave)
    expect(working.breath).toBeGreaterThan(still.breath)
  })
})

describe('the cold in the hands and the core', () => {
  const at = (s: Survival) => cues(s, { airTempC: -20, radiantWm2: 0 })

  test('a warm, rested pilot is crisp: no tremor, stiffness, heavy legs or drift', () => {
    expect(rested()).toMatchObject({ shiver: 0, tremor: 0, stiffness: 0, winded: 0, pace: 1, sprint: 1, frost: 0, steam: 0 })
    // Even in cold air, a warm body shows only its breath.
    expect(at(fresh())).toMatchObject({ tremor: 0, stiffness: 0, winded: 0, pace: 1, sprint: 1 })
    // And a mildly chilled one has steady hands.
    expect(at({ ...fresh(), chill: 0.25 }).tremor).toBe(0)
  })

  test('cold hands tremble, then go stiff and slow; wet ones sooner', () => {
    const chilled = at({ ...fresh(), chill: 0.6 })
    expect(chilled.tremor).toBeGreaterThan(0.4)
    expect(chilled.stiffness).toBeLessThan(0.1)
    expect(at({ ...fresh(), chill: 0.5, wetness: 1 }).tremor).toBeGreaterThan(at({ ...fresh(), chill: 0.5 }).tremor)
    const numb = at({ ...fresh(), chill: 0.95, coreTempC: 34.5 })
    expect(numb.tremor).toBe(1)
    expect(numb.stiffness).toBeGreaterThan(0.8)
    expect(numb.pace).toBeLessThan(0.9)
    expect(numb.sprint).toBe(0)
  })

  test('deep hypothermia harms in the open, and stops once the core is back up or in warm shelter', () => {
    const open_ = open({ airTempC: -25, windMs: 10 })
    expect(coldHarm(fresh(), open_)).toBe(0)
    expect(coldHarm({ ...fresh(), coreTempC: body.hypothermicC }, open_)).toBe(0)
    const deep: Survival = { ...fresh(), chill: 1, coreTempC: 34 }
    const harm = coldHarm(deep, open_)
    expect(harm).toBeGreaterThan(0.3)
    expect(harm).toBeLessThan(1) // gradual: minutes, not seconds
    expect(coldHarm({ ...deep, coreTempC: 33 }, open_)).toBeGreaterThan(harm)
    // In the heated cabin, or beside a lit stove, rewarming has begun.
    expect(warmth(sheltered(22))).toBe(1)
    expect(coldHarm(deep, sheltered(22))).toBe(0)
    expect(coldHarm(deep, { ...sheltered(2), radiantWm2: 250 })).toBe(0)
    // A cold, unheated shelter is not enough; nor is a warm windy day.
    expect(coldHarm(deep, sheltered(-5))).toBeGreaterThan(0)
    expect(warmth(open({ airTempC: 22, windMs: 4 }))).toBe(0)
    // A wet pilot left in a blizzard goes hypothermic and is harmed; the harm stops the moment they
    // reach a heated shelter, where the core starts back up.
    const blizzard = open({ airTempC: -25, windMs: 12, snow: 1 })
    const lost = hold({ ...fresh(), wetness: 1 }, blizzard, 3600)
    expect(coldHarm(lost, blizzard)).toBeGreaterThan(0)
    const stove = { ...sheltered(22), radiantWm2: 150 }
    expect(coldHarm(lost, stove)).toBe(0)
    expect(hold(lost, stove, 1800).coreTempC).toBeGreaterThan(lost.coreTempC + 0.5)
  })

  test('wounds mend slower cold and wet in the open, faster warm and dry inside', () => {
    const calm = open({ airTempC: 15, windMs: 3 })
    expect(healing(fresh(), calm)).toBe(1)
    const wetCold: Survival = { wetness: 0.9, chill: 0.8, coreTempC: 36, exertion: 0 }
    expect(healing(wetCold, open({ airTempC: -15, windMs: 6 }))).toBeLessThan(0.5)
    expect(healing({ ...wetCold, coreTempC: 34 }, open({ airTempC: -15, windMs: 6 }))).toBeLessThan(healing(wetCold, open({ airTempC: -15, windMs: 6 })))
    expect(healing(fresh(), sheltered(22))).toBeCloseTo(1.6, 5)
    // Inside but still soaked and cold, the warmth helps less than once dry.
    expect(healing(wetCold, sheltered(22))).toBeLessThan(healing(fresh(), sheltered(22)))
  })
})

describe('nonsense in, the body unharmed', () => {
  test('non-finite time and exposure leave the body as it was', () => {
    const s: Survival = { wetness: 0.3, chill: 0.2, coreTempC: 36.5, exertion: 0.4 }
    for (const dt of [NaN, Infinity, -1, 0]) expect(stepSurvival(s, open(), dt)).toBe(s)
    expect(stepSurvival(s, open({ airTempC: NaN }), 1)).toBe(s)
    expect(heatFlows(s, open({ airTempC: Infinity })).net).toBe(0)
  })

  test('non-finite fields read as nothing and never poison the body', () => {
    const s = stepSurvival(fresh(), open({ windMs: NaN, rain: NaN, snow: Infinity, immersion: NaN, waterTempC: NaN, radiantWm2: NaN, activity: NaN }), 1)
    for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true)
    expect(s.wetness).toBe(0)
    const broken = { wetness: NaN, chill: Infinity, coreTempC: NaN, exertion: NaN } as Survival
    const stepped = stepSurvival(broken, open(), 1)
    for (const v of Object.values(stepped)) expect(Number.isFinite(v)).toBe(true)
    for (const v of Object.values(cues(broken, { airTempC: NaN, radiantWm2: NaN, activity: NaN }))) expect(Number.isFinite(v)).toBe(true)
    expect(Number.isFinite(healing(broken, open({ airTempC: NaN })))).toBe(true)
    expect(coldHarm(broken, open())).toBe(0)
    expect(effort(NaN, NaN, NaN, NaN)).toBe(0)
    expect(effort(Infinity)).toBe(0)
  })
})

describe('saves', () => {
  test('a save from before exertion reads as rested; a bad exertion is refused', () => {
    expect(readSurvival({ wetness: 0.2, chill: 0.1, coreTempC: 36.9 })).toEqual({ wetness: 0.2, chill: 0.1, coreTempC: 36.9, exertion: 0 })
    expect(readSurvival({ wetness: 0.2, chill: 0.1, coreTempC: 36.9, exertion: 0.5 })?.exertion).toBe(0.5)
    for (const exertion of [NaN, Infinity, -0.1, 1.5, '0.5', null]) expect(readSurvival({ wetness: 0, chill: 0, coreTempC: 37, exertion })).toBeUndefined()
    expect(readSurvival({ wetness: 0, chill: NaN, coreTempC: 37 })).toBeUndefined()
  })
})

describe('heat from what the pilot built', () => {
  const weather: Weather = { ambientTempC: -18, windSpeedMs: 7, sunIrradiance: 0 }
  // The pilot's exposure beside a build, read from the live machines the way the game does.
  function exposureAt(m: ReturnType<typeof createMachines>, at: [number, number, number], s: Survival): Exposure {
    const inside = m.shelterAt(at)
    let radiant = 0
    for (const e of m.emitters()) radiant += e.radiantW / (4 * Math.PI * Math.max(0.6, Math.hypot(e.at[0] - at[0], e.at[1] - at[1], e.at[2] - at[2])) ** 2)
    void s
    return open({ airTempC: inside ? inside.airTempC : weather.ambientTempC, windMs: inside ? 0 : weather.windSpeedMs, radiantWm2: radiant, waterTempC: 1 })
  }
  function warmUp(f: FieldState, id: string, minutes: number) {
    const m = createMachines()
    m.sync(f, () => weather)
    for (let t = 0; t < minutes * 60; t += 0.25) m.step(0.25, () => weather, () => true)
    return m
  }
  function sit(m: ReturnType<typeof createMachines>, at: [number, number, number], start: Survival, seconds: number) {
    let s = start
    for (let t = 0; t < seconds; t += 1) {
      // The machines and the body share one clock: four quarter-second machine steps per body second.
      for (let k = 0; k < 4; k++) m.step(0.25, () => weather, () => true)
      s = stepSurvival(s, exposureAt(m, at, s), 1)
    }
    return s
  }
  const wetCold: Survival = { wetness: 0.8, chill: 0.6, coreTempC: 36.2, exertion: 0 }

  test('a lit wood-stove shelter dries and warms a soaked pilot; the same shelter with a cold stove does not', () => {
    const lit = place(emptyField(), 'shelter', 'Shelter', blueprint('shelter')!.make(), { x: 0, y: 0, z: 0, yaw: 0 })
    const cold = remember(lit.field, 'shelter-1', { stoves: { stove: { fuelKg: 0, lit: false } }, switches: {} })
    const besideStove = toWorld(lit.build.pose, [0.75, 1.0, 0.4])
    const warm = sit(warmUp(lit.field, 'shelter-1', 40), besideStove, wetCold, 900)
    const unheated = sit(warmUp(cold, 'shelter-1', 40), besideStove, wetCold, 900)
    expect(warm.wetness).toBeLessThan(wetCold.wetness - 0.2)
    expect(warm.wetness).toBeLessThan(unheated.wetness - 0.15)
    expect(warm.coreTempC).toBeGreaterThan(unheated.coreTempC + 0.2)
    expect(warm.chill).toBeLessThan(unheated.chill)
    expect(cues(warm, { airTempC: 10, radiantWm2: 100 }).steam).toBeGreaterThan(0)
  })

  test('the powered electric heater in the cabin warms the pilot; with its wind charger and bank dead, it does not', () => {
    const live = place(emptyField(), 'cabin', 'Cabin', blueprint('cabin')!.make(), { x: 0, y: 0, z: 0, yaw: 0 })
    const inCabin = toWorld(live.build.pose, [0.2, 1.1, 0.1])
    const powered = warmUp(live.field, 'cabin-1', 30)
    const dead = createMachines()
    dead.sync(live.field, () => weather)
    const bank = dead.runtime('cabin-1')!.model.elementOf.get('cabin/battery')!
    // A flat bank, a calm day, and the heater's fuse already blown: no power anywhere.
    dead.runtime('cabin-1')!.state.chargeAh[bank] = 0
    const fuse = dead.runtime('cabin-1')!.model.elementOf.get('cabin/heater-fuse')!
    dead.runtime('cabin-1')!.state.open[fuse] = 1
    for (let t = 0; t < 30 * 60; t += 0.25) dead.step(0.25, () => weather, () => true)
    expect(powered.read('cabin-1', 'cabin/air')!.temperatureC).toBeGreaterThan(dead.read('cabin-1', 'cabin/air')!.temperatureC + 15)
    const warm = sit(powered, inCabin, wetCold, 900)
    const cold = sit(dead, inCabin, wetCold, 900)
    expect(warm.coreTempC).toBeGreaterThan(cold.coreTempC + 0.2)
    expect(warm.wetness).toBeLessThan(cold.wetness - 0.1)
    expect(warm.chill).toBeLessThan(cold.chill)
  })

  test('wading in cold water never qualifies as warm shelter even in calm sunlight', () => {
    const wading = open({ airTempC: 14.5, windMs: 0, rain: 0, snow: 0, immersion: 0.2, waterTempC: 3, radiantWm2: 140 })
    const hypothermic: Survival = { wetness: 1, chill: 0.9, coreTempC: 34.7, exertion: 0 }
    expect(warmth(wading)).toBe(0)
    expect(coldHarm(hypothermic, wading)).toBeGreaterThan(0.1)
    expect(healing(hypothermic, wading)).toBeLessThan(0.2)
    expect(warmth({ ...wading, immersion: Number.NaN })).toBe(0)
  })

  test('breath cycle ignores non-finite and non-positive dt without poisoning subsequent frames', () => {
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          createRadialGradient: () => ({ addColorStop() {} }),
          fillStyle: null,
          fillRect() {},
        }),
      }),
    })
    try {
      const scene = new T.Scene()
      const cam = new T.PerspectiveCamera()
      const puffs = breath(scene)
      const wind = { x: 0, z: 0 }
      puffs.update(0.5, cam, 0.5, 0, 24, 0.5, wind)
      const before = puffs.cycle
      expect(before).toBeCloseTo(0.2, 6)
      for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, 0, -1]) {
        puffs.update(bad, cam, 0.5, 0, 24, 0.5, wind)
        expect(puffs.cycle).toBe(before)
      }
      puffs.update(0.5, cam, 0.5, 0, 24, 0.5, wind)
      expect(puffs.cycle).toBeCloseTo(0.4, 6)
      puffs.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
