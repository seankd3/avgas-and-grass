import { describe, expect, test } from 'vitest'
import { createMachines, type Weather } from '../build/machines'
import { blueprint, emptyField, place, remember, toWorld, type FieldState } from '../build/state'
import { cues, type Exposure, fresh, heatFlows, readSurvival, stepSurvival, type Survival } from './survival'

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
  const wetCold: Survival = { wetness: 0.8, chill: 0.6, coreTempC: 36.2 }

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
})
