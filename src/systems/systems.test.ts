import { describe, expect, test } from 'vitest'
import { cockpitState, type CockpitState } from '../cockpit/interaction'
import { configurations, createSystems, startFuel, type Flying, type Weather } from '.'
import * as engine from './engine'
import { BATTERY } from './electrics'
import { TANK, UNUSABLE } from './fuel'

const step = 1 / 120
function weather(temp = 15, liquid = 0, icingRate = 0): Weather {
  return { sample: () => ({ temp, liquid, rain: 0, cloud: 0 }), icingRate }
}
function rig(start: 'running' | 'cold', w = weather()) {
  const systems = createSystems({ weather: w })
  const plane: Flying = { x: 0, y: 100, z: 0, speed: 0, throttle: 0 }
  const controls: CockpitState = { ...cockpitState(), ...configurations[start] }
  systems.reset(start, plane)
  const run = (seconds: number, each?: () => void) => {
    for (let t = 0; t < seconds; t += step) {
      each?.()
      systems.update(step, plane, controls)
    }
  }
  const prime = (strokes: number) => {
    for (let i = 0; i < strokes; i++) {
      controls.primer = true
      run(0.3)
      controls.primer = false
      run(0.3)
    }
  }
  return { systems, plane, controls, run, prime, read: systems.read }
}

describe('engine calibration', () => {
  const full = { throttle: 1, mixture: 1, sparks: 2, carbHeat: false, starter: 0, fuel: 1 } as const
  test('idles near 650 rpm and runs up to about 2,300 static', () => {
    const warm = engine.warm()
    expect(engine.steadyRpm(warm, { ...full, throttle: 0 }, engine.standardAir, 0)).toBeCloseTo(650, -1)
    expect(engine.steadyRpm(warm, full, engine.standardAir, 0)).toBeCloseTo(2300, -2)
    // The fixed-pitch prop unloads in flight, so full throttle at 100 mph turns faster.
    expect(engine.steadyRpm(warm, full, engine.standardAir, 45)).toBeGreaterThan(2550)
    expect(engine.STATIC_POWER / 745.7).toBeGreaterThan(120)
    expect(engine.STATIC_POWER / 745.7).toBeLessThan(140)
  })
  test('loses power with height as Gagg and Farrar have it', () => {
    const warm = engine.warm()
    const high = { ...engine.standardAir, pressure: 79_500, temperature: 273.15 } // about 2,000 m
    expect(engine.steadyRpm(warm, full, high, 0)).toBeLessThan(engine.steadyRpm(warm, full, engine.standardAir, 0) - 80)
  })
})

describe('fuel', () => {
  test('burns about 30 L/h at cruise, evenly from both tanks', () => {
    const { plane, run, read } = rig('running')
    plane.speed = 45
    plane.throttle = 0.75
    run(600)
    expect(read.running).toBe(true)
    expect(read.fuelFlow).toBeGreaterThan(24)
    expect(read.fuelFlow).toBeLessThan(36)
    const used = 2 * startFuel - read.fuelLeft - read.fuelRight
    expect(used).toBeGreaterThan(4)
    expect(used).toBeLessThan(6)
    expect(read.fuelLeft).toBeCloseTo(read.fuelRight, 3)
  })

  test('leaning to best power cuts the flow', () => {
    const { plane, controls, run, read } = rig('running')
    plane.speed = 45
    plane.throttle = 0.75
    run(30)
    const rich = read.fuelFlow
    controls.mixture = 0.9
    run(30)
    expect(read.running).toBe(true)
    expect(read.fuelFlow).toBeLessThan(rich * 0.93)
  })

  test('the selector draws from one tank only', () => {
    const { plane, controls, run, read } = rig('running')
    plane.throttle = 0.6
    controls.fuelSelector = 'L'
    run(120)
    expect(read.fuelRight).toBe(startFuel)
    expect(read.fuelLeft).toBeLessThan(startFuel - 0.3)
  })

  test('starves several seconds after the valve closes, and restarts windmilling when it opens', () => {
    const { plane, controls, run, read } = rig('running')
    plane.speed = 45
    plane.throttle = 0.75
    run(20)
    controls.fuelSelector = 'OFF'
    run(4)
    expect(read.running).toBe(true) // the bowl and line still hold fuel
    run(40)
    expect(read.starved).toBe(true)
    expect(read.running).toBe(false)
    expect(read.power).toBe(0)
    controls.fuelSelector = 'BOTH'
    run(20)
    expect(read.running).toBe(true)
    expect(read.power).toBeGreaterThan(0.5)
  })

  test('runs a tank dry down to its unusable fuel', () => {
    const { systems, plane, controls, run, read } = rig('running')
    systems.fuel.left = UNUSABLE + 0.3
    controls.fuelSelector = 'L'
    plane.speed = 40
    plane.throttle = 0.8
    run(120)
    expect(read.running).toBe(false)
    expect(read.fuelLeft).toBeCloseTo(UNUSABLE, 1)
    expect(TANK).toBeCloseTo(68.1)
  })
})

describe('electrics', () => {
  test('the lights and pitot heat drain a battery left on with the engine stopped', () => {
    const { controls, run, read } = rig('cold')
    Object.assign(controls, { master: true, navLights: true, strobe: true, landingLight: true, pitotHeat: true })
    run(1800)
    // 385 W for half an hour from 412 Wh.
    expect(read.battery).toBeLessThan(0.6)
    expect(read.battery).toBeGreaterThan(0.45)
    expect(read.ammeter).toBeLessThan(-20)
    run(2400)
    // At 15 °C the bottom 8 % of the charge is out of reach until the battery warms.
    expect(read.battery).toBeLessThan(0.1)
    expect(read.busPowered).toBe(false)
    expect(read.lamps.landing).toBe(0)
  })

  test('charging never drains a cold, full battery', () => {
    const { plane, run, read } = rig('running', weather(-10))
    plane.throttle = 0.6
    run(30)
    expect(read.battery).toBeGreaterThan(0.999)
    expect(read.ammeter).toBeGreaterThanOrEqual(0)
  })

  test('a cold battery cranks slower', () => {
    const crank = (celsius: number) => {
      const { systems, controls, run, read } = rig('cold', weather(celsius))
      systems.engine.oil = systems.engine.head = 288 // same oil, only the battery differs
      controls.master = true
      controls.mags = 'START'
      run(3)
      return read.rpm
    }
    expect(crank(-15)).toBeLessThan(crank(20) - 40)
  })

  test('nothing draws with the master off', () => {
    const { controls, run, read } = rig('cold')
    Object.assign(controls, { navLights: true, landingLight: true })
    run(600)
    expect(read.battery).toBe(1)
    expect(read.lamps.nav).toBe(0)
  })

  test('the alternator charges above about 1,000 rpm, not at idle, and only with ALT on', () => {
    const { systems, plane, controls, run, read } = rig('running')
    systems.electrics.charge = BATTERY / 2
    run(60)
    expect(read.ammeter).toBeLessThan(0) // at idle the lights out-draw the alternator
    const low = read.battery
    plane.throttle = 0.4
    run(600)
    expect(read.rpm).toBeGreaterThan(1300)
    expect(read.ammeter).toBeGreaterThan(5)
    expect(read.battery).toBeGreaterThan(low + 0.03)
    controls.alternator = false
    const charge = read.battery
    run(120)
    expect(read.battery).toBeLessThan(charge)
  })
})

describe('starting', () => {
  test('the starter needs the master and the battery', () => {
    const { systems, controls, run, read } = rig('cold')
    controls.mags = 'START'
    run(2)
    expect(read.rpm).toBe(0)
    controls.master = true
    run(2)
    expect(read.cranking).toBe(true)
    expect(read.rpm).toBeGreaterThan(200)
    systems.electrics.charge = 1
    run(2)
    expect(read.cranking).toBe(false)
    expect(read.clicking).toBe(true)
  })

  test('the start sequence from cold and dark', () => {
    const { plane, controls, run, prime, read } = rig('cold')
    controls.master = true
    controls.fuelSelector = 'BOTH'
    controls.mixture = 1
    prime(3)
    plane.throttle = 0.1
    controls.mags = 'START'
    let seconds = 0
    run(6, () => {
      if (read.running) controls.mags = 'BOTH'
      else seconds += step
    })
    controls.mags = 'BOTH'
    expect(seconds).toBeLessThan(5)
    run(15)
    expect(read.running).toBe(true)
    expect(read.rpm).toBeGreaterThan(700)
    expect(read.rpm).toBeLessThan(1500)
    expect(read.oilPressure).toBeGreaterThan(25)
  })

  test('a cold engine will not start unprimed, or with the fuel off', () => {
    for (const setup of [{ strokes: 0, selector: 'BOTH' }, { strokes: 3, selector: 'OFF' }] as const) {
      const { systems, plane, controls, run, prime, read } = rig('cold')
      controls.master = true
      controls.fuelSelector = setup.selector
      controls.mixture = 1
      if (setup.selector === 'OFF') systems.fuel.bowl = 0
      prime(setup.strokes)
      plane.throttle = 0.1
      controls.mags = 'START'
      run(8)
      controls.mags = 'BOTH'
      run(3)
      expect(read.running).toBe(false)
    }
  })

  test('over-priming floods it; cranking at full throttle with the mixture cut clears it', () => {
    const { plane, controls, run, prime, read } = rig('cold')
    controls.master = true
    controls.fuelSelector = 'BOTH'
    controls.mixture = 1
    prime(8)
    plane.throttle = 0.1
    controls.mags = 'START'
    run(3)
    expect(read.running).toBe(false)
    controls.mags = 'OFF'
    run(0.5)
    // Clearing a flooded engine: throttle open, mixture cut, crank on the mags.
    plane.throttle = 1
    controls.mixture = 0
    controls.mags = 'START'
    run(8, () => {
      if (read.running) {
        plane.throttle = 0.1
        controls.mixture = 1
      }
    })
    controls.mixture = 1
    plane.throttle = 0.1
    run(3, () => {
      if (!read.running) controls.mags = 'START'
      else controls.mags = 'BOTH'
    })
    controls.mags = 'BOTH'
    run(5)
    expect(read.running).toBe(true)
  })

  test('a warm engine starts without priming', () => {
    const { systems, plane, controls, run, read } = rig('running')
    controls.mixture = 0
    run(15)
    expect(read.rpm).toBe(0)
    expect(systems.engine.oil).toBeGreaterThan(340)
    controls.mixture = 1
    plane.throttle = 0.1
    controls.mags = 'START'
    run(4, () => {
      if (read.running) controls.mags = 'BOTH'
    })
    controls.mags = 'BOTH'
    run(5)
    expect(read.running).toBe(true)
  })

  test('shutdown: idle cut-off stops it, then mags and master off', () => {
    const { controls, run, read } = rig('running')
    controls.mixture = 0
    run(10)
    expect(read.running).toBe(false)
    expect(read.rpm).toBe(0)
    controls.mags = 'OFF'
    controls.master = false
    run(1)
    expect(read.busPowered).toBe(false)
    expect(read.lamps.nav).toBe(0)
  })

  test('magnetos: one drops rpm within limits, off stops it', () => {
    const { plane, controls, run, read } = rig('running')
    plane.throttle = 0.45
    run(15)
    const both = read.rpm
    controls.mags = 'L'
    run(10)
    const drop = both - read.rpm
    expect(drop).toBeGreaterThan(25)
    expect(drop).toBeLessThan(175)
    controls.mags = 'OFF'
    run(8)
    expect(read.running).toBe(false)
    expect(read.power).toBe(0)
  })
})

describe('icing', () => {
  test('carburettor ice builds in humid air at low power and carb heat clears it', () => {
    const { plane, controls, run, read } = rig('running', weather(10, 1))
    plane.speed = 35
    plane.throttle = 0.35
    run(20)
    const clean = read.rpm
    expect(read.carbIceRisk).toBeGreaterThan(0.8)
    run(600)
    expect(read.carbIce).toBeGreaterThan(0.05)
    expect(read.rpm).toBeLessThan(clean - 50)
    controls.carbHeat = true
    run(240)
    expect(read.carbIce).toBeLessThan(0.01)
    controls.carbHeat = false
    run(10)
    expect(read.rpm).toBeGreaterThan(clean - 20)
  })

  test('carb heat costs power by warming the intake', () => {
    const { plane, controls, run, read } = rig('running', weather(15, 0))
    plane.throttle = 1
    run(10)
    const cold = read.rpm
    controls.carbHeat = true
    run(10)
    expect(read.rpm).toBeLessThan(cold - 40)
  })

  test('the pitot blocks in icing without heat; with heat it reads', () => {
    for (const heat of [false, true]) {
      const { plane, controls, run, read } = rig('running', weather(-5, 1, 0.006))
      plane.speed = 40
      controls.pitotHeat = heat
      run(120)
      expect(read.pitotBlocked).toBe(!heat)
      if (heat) expect(read.indicatedSpeed).toBeGreaterThan(35)
      else expect(read.indicatedSpeed).toBeLessThan(10)
    }
  })
})

test('snapshot and restore carry the state across a code swap', () => {
  const a = rig('running')
  a.plane.throttle = 0.7
  a.run(30)
  const b = rig('cold')
  b.systems.restore(JSON.parse(JSON.stringify(a.systems.snapshot())))
  b.plane.throttle = 0.7
  Object.assign(b.controls, a.controls)
  a.run(1)
  b.run(1)
  expect(b.read.rpm).toBeCloseTo(a.read.rpm, 3)
  expect(b.read.fuelLeft).toBeCloseTo(a.read.fuelLeft, 6)
})

test('a flight starting airborne has the engine already at its power', () => {
  const systems = createSystems({ weather: weather() })
  const plane = { x: 0, y: 100, z: 0, speed: 28, throttle: 0.28 }
  systems.reset('running', plane)
  systems.update(step, plane, { ...cockpitState(), ...configurations.running })
  expect(systems.rpm).toBeGreaterThan(1200)
  expect(systems.power).toBeGreaterThan(0.05)
})
