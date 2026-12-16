import { describe, expect, test } from 'vitest'
import { cockpitState, type CockpitState } from '../cockpit/interaction'
import {
  configurations,
  contaminate,
  createSystems,
  diagnoseSystems,
  healthy,
  readWear,
  serviceSystem,
  type Flying,
  type Weather,
} from '.'
import * as engine from './engine'
import * as electrics from './electrics'
import * as fuel from './fuel'

const step = 1 / 60
function weather(temp = 15, liquid = 0): Weather {
  return { sample: () => ({ temp, liquid, rain: 0, cloud: 0 }), icingRate: 0 }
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
  return { systems, plane, controls, run, read: systems.read }
}

describe('carburettor ice', () => {
  test('builds progressively in cool, wet air at part throttle and costs rpm', () => {
    const { plane, run, read } = rig('running', weather(8, 1))
    plane.speed = 35
    plane.throttle = 0.35
    run(20)
    const clean = read.rpm
    const ice: number[] = []
    for (let i = 0; i < 6; i++) {
      run(120)
      ice.push(read.carbIce)
    }
    for (let i = 1; i < ice.length; i++) expect(ice[i]).toBeGreaterThan(ice[i - 1])
    expect(read.rpm).toBeLessThan(clean - 50)
  })

  test('does not build in warm dry air', () => {
    const w: Weather = { sample: () => ({ temp: 35, liquid: 0, rain: 0, cloud: 0 }), icingRate: 0 }
    const { plane, run, read } = rig('running', w)
    plane.speed = 35
    plane.throttle = 0.35
    run(900)
    expect(read.carbIce).toBe(0)
  })

  test('carb heat melts it over a minute or two, roughening the engine, with the warm-air rpm dip', () => {
    const { plane, controls, run, read } = rig('running', weather(8, 1))
    plane.speed = 35
    plane.throttle = 0.35
    run(20)
    const clean = read.rpm
    run(900)
    const iced = read.carbIce
    expect(iced).toBeGreaterThan(0.08)
    controls.carbHeat = true
    run(5)
    expect(read.carbIce).toBeLessThan(iced) // melting...
    expect(read.carbIce).toBeGreaterThan(iced * 0.5) // ...but not at once
    expect(read.roughness).toBeGreaterThan(0.05) // the melt water
    run(240)
    expect(read.carbIce).toBe(0)
    // Clear of ice with the heat still on, the warm intake costs rpm against a cold clean engine.
    expect(read.rpm).toBeLessThan(clean - 15)
    controls.carbHeat = false
    run(10)
    expect(read.rpm).toBeGreaterThan(clean - 20)
  })
})

describe('spark plug fouling', () => {
  // A long rich idle on a cold morning, then the mag check.
  function idled(minutes: number) {
    const r = rig('running', weather(-10))
    r.run(minutes * 60)
    return r
  }

  test('a long rich, cold idle fouls the plugs and the left magneto drops more', () => {
    const { systems } = idled(25)
    const d = systems.diagnose()
    expect(systems.wear.plugs.left.carbon).toBeGreaterThan(systems.wear.plugs.right.carbon)
    expect(d.magCheck.dropLeft).toBeGreaterThan(d.magCheck.dropRight + 50) // a failed mag check
    expect(d.findings.some((f) => f.job === 'plugs')).toBe(true)
    expect(d.findings.find((f) => f.job === 'plugs')!.remedy).toBe('run-up')
  })

  test('the live mag check shows the same asymmetry, and on both it runs nearly as well', () => {
    const { systems, plane, controls, run, read } = idled(25)
    const worn = readWear(systems.wear)
    plane.throttle = 0.64
    const check = () => {
      controls.mags = 'BOTH'
      run(6)
      const both = read.rpm
      const roughBoth = read.roughness
      controls.mags = 'L'
      run(6)
      const left = both - read.rpm
      controls.mags = 'R'
      run(6)
      const right = both - read.rpm
      controls.mags = 'BOTH'
      return { both, left, right, roughBoth }
    }
    const dirty = check()
    expect(dirty.left).toBeGreaterThan(dirty.right + 50)
    systems.wear = healthy()
    const clean = check()
    expect(Math.abs(clean.left - clean.right)).toBeLessThan(5)
    // On both magnetos it's a mild, rough loss, not a sabotaged take-off.
    expect(dirty.both).toBeGreaterThan(clean.both - 60)
    expect(worn.plugs.left.carbon).toBeGreaterThan(0.2)
  })

  test('a leaned run-up burns light fouling off', () => {
    const { systems, plane, controls, run } = idled(25)
    const before = systems.diagnose().magCheck
    const carbon = systems.wear.plugs.left.carbon
    controls.mixture = 0.85
    plane.throttle = 0.7
    run(150)
    const after = systems.diagnose().magCheck
    expect(systems.wear.plugs.left.carbon).toBeLessThan(carbon * 0.4)
    expect(after.dropLeft).toBeLessThan(before.dropLeft - 50)
    expect(after.dropLeft - after.dropRight).toBeLessThan(50) // passes
  })

  test('lead fouling stays through a run-up and needs the plugs serviced', () => {
    const { systems, plane, controls, run } = rig('running')
    systems.wear.plugs.left = { carbon: 0.1, lead: 0.5 }
    controls.mixture = 0.85
    plane.throttle = 0.7
    run(180)
    expect(systems.wear.plugs.left.lead).toBe(0.5)
    const d = systems.diagnose()
    expect(d.magCheck.dropLeft).toBeGreaterThan(d.magCheck.dropRight + 100)
    expect(d.findings.find((f) => f.job === 'plugs')!.remedy).toBe('field')
    expect(systems.serviceSystem('plugs')).toEqual(['plugs'])
    const serviced = systems.diagnose().magCheck
    expect(serviced.dropLeft).toBeCloseTo(serviced.dropRight, 6)
  })

  test('cruise, full rich, never fouls', () => {
    const { systems, plane, run } = rig('running', weather(-10))
    plane.speed = 45
    plane.throttle = 0.75
    run(1200)
    expect(systems.wear.plugs.left.carbon).toBe(0)
  })
})

describe('electrics', () => {
  const crankVolts = (celsius: number) => {
    const { controls, run, read } = rig('cold', weather(celsius))
    controls.master = true
    controls.mags = 'START'
    run(1)
    expect(read.cranking).toBe(true)
    return read.busVolts
  }

  test('a cold-soaked battery sags further cranking', () => {
    const warm = crankVolts(20),
      cold = crankVolts(-20)
    expect(warm).toBeGreaterThan(9.5)
    expect(warm).toBeLessThan(11)
    expect(cold).toBeLessThan(warm - 1)
    // And on the bench the cold battery shows it too, resting at the same voltage.
    const bench = (c: number) => diagnoseSystems(healthy(), { celsius: c }).battery
    expect(bench(-20).restingVolts).toBeCloseTo(bench(20).restingVolts, 6)
    expect(bench(-20).crankingVolts).toBeLessThan(bench(20).crankingVolts - 1)
  })

  test('the regulator holds 14.2 V while charging; the battery alone sits lower', () => {
    const { plane, controls, run, read } = rig('running')
    plane.throttle = 0.6
    run(10)
    expect(read.busVolts).toBeCloseTo(electrics.SETPOINT, 6)
    controls.alternator = false
    run(5)
    expect(read.busVolts).toBeLessThan(12.8)
    expect(read.busVolts).toBeGreaterThan(11.5)
    expect(read.ammeter).toBeLessThan(0)
  })

  test('a glazed belt slips: the ammeter shows discharge and the bus sags', () => {
    const { systems, plane, run, read } = rig('running')
    plane.speed = 40
    plane.throttle = 0.6
    run(20)
    expect(read.ammeter).toBeGreaterThanOrEqual(0)
    systems.wear.belt = 0.85
    run(20)
    expect(read.ammeter).toBeLessThan(-2)
    expect(read.busVolts).toBeLessThan(13)
    const d = systems.diagnose()
    expect(d.charging.slipping).toBe(true)
    expect(d.charging.watts).toBeLessThan(d.charging.rated * 0.6)
    expect(d.findings.some((f) => f.job === 'alternator')).toBe(true)
    systems.serviceSystem('alternator')
    run(20)
    expect(read.ammeter).toBeGreaterThanOrEqual(0)
    expect(read.busVolts).toBeCloseTo(electrics.SETPOINT, 6)
  })

  test('loading a cold belt glazes it; a warm belt carrying its load barely wears', () => {
    const load = (celsius: number, charge: number) => {
      const { systems, plane, controls, run } = rig('running', weather(celsius))
      Object.assign(controls, { pitotHeat: true })
      systems.electrics.charge = charge
      plane.throttle = 0.42 // about 1,500 rpm on the ground
      run(600)
      return systems.wear.belt
    }
    expect(load(-25, electrics.BATTERY * 0.2)).toBeGreaterThan(0.01)
    expect(load(15, electrics.BATTERY)).toBeLessThan(1e-4)
  })

  test('a battery left flat sulfates; replacing it restores capacity', () => {
    const { systems, controls, run, read } = rig('cold')
    systems.electrics.charge = 0
    controls.master = false
    // A day standing flat, in hour-long steps.
    for (let h = 0; h < 24; h++) systems.update(3600, { x: 0, y: 100, z: 0, speed: 0, throttle: 0 }, controls)
    expect(systems.wear.battery).toBeGreaterThan(0.3)
    const d = systems.diagnose()
    expect(d.battery.capacity).toBeLessThan(0.8)
    expect(d.findings.some((f) => f.job === 'battery' && f.remedy === 'hangar')).toBe(true)
    systems.serviceSystem('battery')
    expect(systems.wear.battery).toBe(0)
    run(0.1)
    expect(read.battery).toBeCloseTo(1, 3)
  })
})

describe('fuel contamination', () => {
  test('water past the gascolator stops the engine until it has gone through', () => {
    const { systems, plane, run, read } = rig('running')
    plane.speed = 45
    plane.throttle = 0.75
    run(10)
    const cruise = read.power
    contaminate(systems.wear, { water: fuel.TRAP + 0.04 })
    let lowest = 1
    run(15, () => (lowest = Math.min(lowest, read.power)))
    expect(lowest).toBeLessThan(cruise * 0.2)
    expect(systems.wear.water).toBeCloseTo(fuel.TRAP, 6)
    run(20)
    expect(read.running).toBe(true)
    expect(read.power).toBeGreaterThan(cruise * 0.9)
    expect(systems.serviceSystem('fuel-sump')).toEqual(['fuel-sump'])
    expect(systems.wear.water).toBe(0)
  })

  test('water the gascolator holds never reaches the engine', () => {
    const { systems, plane, run, read } = rig('running')
    plane.throttle = 0.75
    plane.speed = 45
    contaminate(systems.wear, { water: fuel.TRAP * 0.9 })
    let lowest = 1
    run(10)
    const cruise = read.power
    run(30, () => (lowest = Math.min(lowest, read.power)))
    expect(lowest).toBeGreaterThan(cruise * 0.95)
  })

  test('a blocked screen starves full power but runs at low power', () => {
    const { systems, plane, run, read } = rig('running')
    plane.throttle = 1
    run(30)
    const full = read.power
    contaminate(systems.wear, { sediment: 0.9 })
    plane.throttle = 0.3
    run(120)
    expect(read.running).toBe(true)
    expect(read.starved).toBe(false)
    plane.throttle = 1
    let starved = false
    run(60, () => (starved ||= read.starved))
    expect(starved).toBe(true)
    // It surges as the bowl empties and refills: on average well down on power.
    let power = 0,
      flow = 0
    const steps = Math.round(60 / step)
    run(60, () => {
      power += read.power / steps
      flow += read.fuelFlow / steps
    })
    expect(power).toBeLessThan(full * 0.7)
    expect(flow).toBeLessThan(20)
    expect(systems.diagnose().fuel.feed).toBeCloseTo(18, 6)
    systems.serviceSystem('fuel-filter')
    run(60)
    expect(read.running).toBe(true)
    expect(read.starved).toBe(false)
    expect(read.power).toBeGreaterThan(full * 0.9)
  })
})

describe('service and saves', () => {
  test('an ordinary mild-weather flight leaves nothing to find', () => {
    const { systems, plane, run } = rig('running')
    plane.throttle = 0.1
    run(180) // taxi
    plane.throttle = 1
    plane.speed = 30
    run(60) // take-off
    plane.throttle = 0.75
    plane.speed = 45
    run(1800) // cruise
    plane.throttle = 0.1
    plane.speed = 0
    run(120) // taxi in
    expect(systems.diagnose().findings).toEqual([])
    expect(systems.wear.hours).toBeGreaterThan(0.6)
  })

  test('wear survives a JSON round trip, carries on identically, and reset keeps it', () => {
    const a = rig('running', weather(-10))
    a.run(600)
    a.systems.wear.belt = 0.4
    contaminate(a.systems.wear, { water: 0.05, sediment: 0.2 })
    const saved = JSON.parse(JSON.stringify(a.systems.snapshot()))
    const b = rig('cold', weather(-10))
    b.systems.restore(saved)
    expect(b.systems.wear).toEqual(a.systems.wear)
    expect(b.systems.wear).not.toBe(a.systems.wear)
    Object.assign(b.controls, a.controls)
    a.run(30)
    b.run(30)
    expect(b.read.rpm).toBeCloseTo(a.read.rpm, 6)
    expect(b.systems.wear).toEqual(a.systems.wear)
    const kept = readWear(b.systems.wear)
    b.systems.reset('running', b.plane)
    expect(b.systems.wear).toEqual(kept)
  })

  test('saves from before wear, or damaged ones, restore a healthy machine', () => {
    const { systems } = rig('running')
    systems.wear.belt = 0.5
    systems.restore({ time: 3 })
    expect(systems.wear).toEqual(healthy())
    const odd = readWear({ belt: 'x', battery: NaN, water: -2, filter: 7, plugs: { left: { carbon: 0.3 } } })
    expect(odd).toEqual({ ...healthy(), filter: 1, plugs: { left: { carbon: 0.3, lead: 0 }, right: { carbon: 0, lead: 0 } } })
    expect(readWear(null)).toEqual(healthy())
  })

  test('service is deterministic and idempotent', () => {
    const w = healthy()
    w.plugs.right.carbon = 0.4
    w.belt = 0.3
    w.battery = 0.2
    w.water = 0.2
    w.filter = 0.3
    expect(serviceSystem(w, 'all')).toEqual(['plugs', 'alternator', 'battery', 'fuel-sump', 'fuel-filter'])
    expect({ ...w, hours: 0 }).toEqual(healthy())
    expect(serviceSystem(w, 'all')).toEqual([])
    expect(diagnoseSystems(w).findings).toEqual([])
  })
})

describe('backwards compatibility', () => {
  test('full ignition is the same engine as `sparks`', () => {
    const base = { throttle: 0.6, mixture: 1, carbHeat: false, starter: 0, fuel: 1 }
    for (const [sparks, left, right] of [
      [2, 1, 1],
      [1, 1, 0],
      [1, 0, 1],
      [0, 0, 0],
    ] as const) {
      const a = engine.warm(),
        b = engine.warm()
      const x = engine.step(a, { ...base, sparks }, engine.standardAir, 0, 0.01)
      const y = engine.step(b, { ...base, sparks, ignition: { left, right } }, engine.standardAir, 0, 0.01)
      expect(y.torque).toBe(x.torque)
      expect(b).toEqual(a)
    }
  })

  test('balance and draw without wear behave as before', () => {
    const e = { charge: electrics.BATTERY / 2 }
    const switches = { master: true, alternator: true, on: { nav: true, strobe: true, landing: true, pitot: false, radio: true, starter: false } }
    const bus = electrics.balance(e, switches, 2000, -18, 1)
    // Without wear the cold belt never limits: the alternator gives the loads and what the
    // half-charged battery accepts, as it always has.
    expect(bus.slip).toBe(0)
    expect(bus.alternator).toBeCloseTo(245 + 250 * Math.SQRT1_2 + 4, 6)
    expect(bus.volts).toBe(electrics.SETPOINT)
    const f = fuel.fuel(10)
    expect(typeof fuel.draw(f, 'BOTH', 0.01, 1)).toBe('number')
  })
})
