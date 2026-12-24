import { describe, expect, test } from 'vitest'
import { createMachines, freshSnowDensity, SNOWLINE_M, snowLoadPa, type Weather } from './machines'
import { seasonModifiers } from '../wilderness/seasons'
import { blueprint, emptyField, fieldFromJSON, fieldToJSON, rebuild, place, remember, toWorld, type FieldState } from './state'
import { depthInside, roomUnder } from '../audio/rooms'
import { under } from '../weather/shelter'
import { blueprint as drawing, canvasTent } from '../engineering'

const cold: Weather = { ambientTempC: -25, windSpeedMs: 9, sunIrradiance: 0 }
const weather = () => cold
const everywhere = () => true

function field(): FieldState {
  let f = place(emptyField(), 'shelter', 'Wood-stove shelter', blueprint('shelter')!.make(), { x: 0, y: 5, z: 0, yaw: 0.4 }).field
  f = place(f, 'cabin', 'Cabin', blueprint('cabin')!.make(), { x: 60, y: 5, z: 0, yaw: 0 }).field
  f = place(f, 'winch', 'Winch', blueprint('winch')!.make(), { x: -60, y: 5, z: 0, yaw: 0 }).field
  return f
}

/** Run the field's machines for `seconds` in game-sized frames. */
function run(m: ReturnType<typeof createMachines>, seconds: number, frame = 0.25) {
  for (let t = 0; t < seconds; t += frame) m.step(frame, weather, everywhere)
}

describe('placed builds run live in the weather where they stand', () => {
  test('in −25 °C and 9 m/s the stove heats the shelter, the wind charger turns and charges, and the meter reads it', () => {
    const m = createMachines()
    const f = field()
    m.sync(f, weather)
    run(m, 1200)
    // The stove: burning, hot, about 6.5 kW of heat into the shelter.
    const stove = m.read('shelter-1', 'stove')!
    expect(stove.burning).toBe(true)
    // 110 kg of cast iron takes its time: well above the weather after 20 minutes, still climbing.
    expect(stove.temperatureC).toBeGreaterThan(50)
    expect(stove.heatW!).toBeGreaterThan(6000)
    expect(stove.safetyFactor).toBeGreaterThan(1)
    const inside = m.shelterAt(toWorld(f.builds[0].pose, [0.6, 1.0, 0.6]))!
    expect(inside.build).toBe('shelter-1')
    expect(inside.airTempC).toBeGreaterThan(-25 + 5)
    expect(m.shelterAt(toWorld(f.builds[0].pose, [4, 1, 0]))).toBeUndefined()
    // How it sounds in there: thin ply under a steel roof on bare ground, three metres square.
    const heard = roomUnder(m.roofs()[0])
    expect(heard).toMatchObject({ walls: 'plywood', roof: 'steel', floor: 'earth' })
    expect(heard.width).toBeCloseTo(3, 0)
    // The wind charger: shaft rpm, generator volts and amps into the bank, the heater's watts.
    const rotor = m.read('cabin-2', 'tower/rotor')!
    expect(rotor.rpm!).toBeGreaterThan(300)
    const gen = m.read('cabin-2', 'tower/generator')!
    expect(gen.voltageV!).toBeGreaterThan(24)
    expect(Math.abs(gen.currentA!)).toBeGreaterThan(10)
    // The thermostat has brought the insulated cabin up from −25 °C; its relay time-proportions the heater.
    expect(m.read('cabin-2', 'cabin/air')!.temperatureC).toBeGreaterThan(5)
    const heater = m.read('cabin-2', 'cabin/heater')!
    expect(heater.heatW).toBe(heater.powerW)
    expect(heater.temperatureC).toBeGreaterThan(0)
    const mast = m.read('cabin-2', 'tower/mast')!
    expect(mast.safetyFactor).toBeGreaterThan(1)
    expect(mast.safetyFactor).toBeLessThan(1000)
    expect(mast.failure).toBeUndefined()
    // Both are hot things that warm whoever stands near.
    const hot = m.emitters()
    expect(hot.find((e) => e.path === 'stove')!.radiantW).toBeGreaterThan(500)
    expect(hot.some((e) => e.path === 'cabin/heater')).toBe(true)
    // Standing in that weather breaks nothing: no structural damage to remember.
    for (const b of f.builds) expect(m.remembered(b.id)!.structural).toEqual({})
  })

  test('the winch switch runs the motor and the drum; its state is remembered and carried into a rebuilt runtime', () => {
    const m = createMachines()
    let f = field()
    m.sync(f, weather)
    expect(m.toggle('winch-3')).toEqual([{ path: 'switch', on: true }])
    run(m, 3, 0.05)
    const motor = m.read('winch-3', 'motor')!
    expect(motor.rpm!).toBeGreaterThan(100)
    expect(motor.currentA!).toBeGreaterThan(20)
    expect(m.read('winch-3', 'drum')!.rpm!).toBeGreaterThan(1)
    const saved = m.remembered('winch-3')!
    expect(saved.switches).toEqual({ switch: true })
    // A reload: a fresh set of machines from the saved build starts with the switch where it was left.
    f = remember(f, 'winch-3', saved)
    const again = createMachines()
    again.sync(f, weather)
    run(again, 1, 0.05)
    expect(again.read('winch-3', 'motor')!.rpm!).toBeGreaterThan(50)
  })

  test('stoking a burnt-out stove relights it, and its fuel is what gets saved', () => {
    const m = createMachines()
    let f = place(emptyField(), 'shelter', 'Shelter', blueprint('shelter')!.make(), { x: 0, y: 0, z: 0, yaw: 0 }).field
    f = remember(f, 'shelter-1', { stoves: { stove: { fuelKg: 0, lit: false } }, switches: {} })
    m.sync(f, weather)
    run(m, 60)
    expect(m.read('shelter-1', 'stove')!.burning).toBe(false)
    expect(m.emitters().some((e) => e.path === 'stove')).toBe(false)
    m.stoke('shelter-1', 'stove', 3)
    run(m, 600)
    expect(m.read('shelter-1', 'stove')!.burning).toBe(true)
    const fuel = m.remembered('shelter-1')!.stoves.stove.fuelKg
    expect(fuel).toBeGreaterThan(2)
    expect(fuel).toBeLessThan(3)
  })

  test('far builds keep running at a coarse step; frame hitches are capped', () => {
    const m = createMachines()
    const f = field()
    m.sync(f, weather)
    // Nothing is near: everything gathers time and steps once a second.
    for (let k = 0; k < 40; k++) m.step(0.1, weather, () => false)
    expect(m.runtime('shelter-1')!.time).toBeCloseTo(4, 6)
    // A 30 s hitch advances near machines by the cap, not the whole gap.
    m.step(30, weather, everywhere)
    expect(m.runtime('shelter-1')!.time).toBeLessThan(4.6)
  })
})

test('a depleted and failed battery survives a rebuild and save until the mechanic replaces it', () => {
  const machines = createMachines()
  let f = field()
  machines.sync(f, weather)
  const rt = machines.runtime('winch-3')!
  const i = rt.model.elements.findIndex((e) => e.spec.kind === 'battery')
  const path = rt.model.elements[i].part
  rt.state.chargeAh[i] = 1.2
  rt.state.open[i] = 1
  rt.state.failures.push({ t: 1, part: path, cause: 'Frozen battery' })
  f = rebuild(f, 'winch-3', blueprint('winch')!.make())
  machines.sync(f, weather)
  f = remember(f, 'winch-3', machines.remembered('winch-3')!)
  const restored = fieldFromJSON(fieldToJSON(f))
  machines.clear()
  machines.sync(restored, weather)
  const rebuilt = machines.runtime('winch-3')!
  expect(rebuilt.state.chargeAh[i]).toBeCloseTo(1.2)
  expect(rebuilt.state.open[i]).toBe(1)
  expect(machines.read('winch-3', path)?.failure).toMatch(/Frozen/)
  machines.service('winch-3', path)!.replace()
  expect(rebuilt.state.chargeAh[i]).toBeGreaterThan(1.2)
  expect(rebuilt.state.open[i]).toBe(0)
  expect(machines.service('winch-3', path)).toBeUndefined()
  expect(machines.remembered('winch-3')!.electrical![path].cause).toBeUndefined()
})

describe('snow on what is built', () => {
  const summer = seasonModifiers('summer'), autumn = seasonModifiers('autumn'), winter = seasonModifiers('winter')
  test('a summer lowland with no snow falling carries none', () => {
    expect(snowLoadPa({ snow: 0, tempC: 14, y: 30 }, summer)).toBe(0)
    expect(snowLoadPa({ tempC: 14, y: 30 }, summer)).toBe(0)
    expect(snowLoadPa({ snow: NaN, tempC: -5, y: 30 }, autumn)).toBe(0)
  })

  test('wet storm snow at the thaw weighs several times cold powder from the same storm', () => {
    expect(freshSnowDensity(-20)).toBeCloseTo(70, 0)
    expect(freshSnowDensity(0)).toBe(300)
    expect(freshSnowDensity(3)).toBe(300)
    const powder = snowLoadPa({ snow: 0.6, tempC: -15, y: 30 }, autumn)
    const wet = snowLoadPa({ snow: 0.6, tempC: -0.5, y: 30 }, autumn)
    expect(powder).toBeGreaterThan(450)
    expect(powder).toBeLessThan(550)
    expect(wet).toBeGreaterThan(3 * powder)
    // The heaviest storm the front makes (all of it snow, just below freezing): about 2.6 kPa.
    const peak = snowLoadPa({ snow: 1, tempC: -1, y: 30 }, autumn)
    expect(peak).toBeGreaterThan(2500)
    expect(peak).toBeLessThan(2800)
    // Snow falls the same everywhere below the snowline: height alone adds nothing.
    expect(snowLoadPa({ snow: 0.6, tempC: -15, y: SNOWLINE_M - 50 }, autumn)).toBe(powder)
  })

  test('above the season\'s snowline the lying snowpack adds its weight, up to about 4.9 kPa high in winter', () => {
    const line = SNOWLINE_M + winter.snowlineShiftM
    expect(snowLoadPa({ snow: 0, tempC: -18, y: line - 10 }, winter)).toBe(0)
    expect(snowLoadPa({ snow: 0, tempC: -18, y: line + 200 }, winter)).toBeCloseTo(9.80665 * 150, 3)
    expect(snowLoadPa({ snow: 0, tempC: -18, y: 900 }, winter)).toBeGreaterThan(4500)
    expect(snowLoadPa({ snow: 0, tempC: -18, y: 3000 }, winter)).toBeCloseTo(9.80665 * 500, 3)
    // The same bench in summer stands below the snowline.
    expect(snowLoadPa({ snow: 0, tempC: 4, y: 900 }, summer)).toBe(0)
    // A storm adds to the pack.
    expect(snowLoadPa({ snow: 0.5, tempC: -18, y: 900 }, winter)).toBeGreaterThan(snowLoadPa({ snow: 0, tempC: -18, y: 900 }, winter) + 300)
  })
})

test('a canvas tent and the insulated cabin are heard as rooms of their own size', () => {
  const asm = drawing('tent').part('tent', canvasTent({ widthM: 3, depthM: 4 }), [0, 0, 0]).assembly
  const cabin = { x: 60, y: 5, z: 0, yaw: 0 }
  let f = place(emptyField(), 'tent', 'Tent', asm, { x: 10, y: 5, z: -20, yaw: 0.7 }).field
  f = place(f, 'cabin', 'Cabin', blueprint('cabin')!.make(), cabin).field
  const m = createMachines()
  m.sync(f, () => ({ ambientTempC: 0, windSpeedMs: 0, sunIrradiance: 0 }))
  const heard = (pose: typeof cabin, at: [number, number, number]) => {
    const [x, y, z] = toWorld(pose, at), roof = m.roofs().find((r) => under(r, { x, y, z }))
    return roof && { room: roomUnder(roof), inside: depthInside(roof, { x, y, z }) }
  }
  const tent = f.builds[0].pose
  expect(heard(tent, [1, 1.5, 0.8])).toMatchObject({ inside: 1, room: { width: 4, depth: 3, walls: 'canvas' } })
  // Through the wall it fades in, and there is nothing outside it.
  expect(heard(tent, [1.8, 1.2, 0])!.inside).toBeCloseTo(0.5)
  expect(heard(tent, [2.2, 1.2, 0])).toBeUndefined()
  expect(heard(cabin, [0, 1.4, 0])!.room).toMatchObject({ walls: 'panel' })
})
