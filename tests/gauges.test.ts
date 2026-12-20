// Every needle on N72AK's panel against what it measures, through a take-off and climb flown with
// the flight model and the systems coupled the way src/main.ts couples them.
import { describe, expect, it, vi } from 'vitest'
import * as T from 'three'
import { Plane, ft, kt, neutral, rad, step, type Controls } from '../src/flight'
import { configurations, createSystems, type Readout, type Weather } from '../src/systems'
import { airframeIce } from '../src/systems/ice'
import { cockpitState, type CockpitState } from '../src/cockpit/interaction'
import { dial, gauges, needles } from '../src/gauges'
import { Pilot } from './pilot'

const deg = 180 / Math.PI

// The flight and its systems, stepped together as main.ts does.
function flight(weather?: Weather) {
  const p = new Plane()
  const systems = createSystems({ weather })
  const controls: CockpitState = { ...cockpitState(), ...configurations.running }
  systems.reset('running', p)
  const tick = (c: Partial<Controls>) => {
    systems.update(step, p, controls)
    p.tick({ ...neutral, ...c, engine: systems.power, rpm: systems.rpm })
  }
  return { p, systems, controls, tick }
}

// Fly a take-off and a 60 kt full-power climb, calling `look` each step with what the pilot is doing.
function takeoffAndClimb(
  f: ReturnType<typeof flight>,
  look: (phase: 'roll' | 'climb', p: Plane, s: Readout) => void,
  until = (p: Plane) => p.agl > 160,
) {
  const { p, systems, tick } = f
  const a = new Pilot()
  for (let i = 0; i < 150 / step && !until(p); i++) {
    const c: Partial<Controls> = { power: 1 }
    if (p.ground) {
      c.rudder = a.steer(p, 0)
      c.pitch = p.speed * kt > 40 ? 0.5 : 0
    } else {
      c.roll = a.heading(p, 0)
      c.rudder = a.coordinate(p)
      c.pitch = p.agl < 12 ? a.climb(p, 1.5) : a.airspeed(p, 60)
    }
    tick(c)
    look(p.ground ? 'roll' : 'climb', p, systems.read)
  }
  expect(p.crash).toBe('')
}

describe('the panel’s scales', () => {
  it('puts each printed mark where its value is read', () => {
    // The face draws its marks with the same `dial` functions the needles turn by, so these pin
    // the faces' layout: 70 kt and 1,500 rpm straight up on 285° sweeps, level flight at nine
    // o'clock on the VSI, a quarter turn per 250 ft on the altimeter.
    expect(dial.airspeed(70)).toBeCloseTo(0, 6)
    expect(dial.airspeed(0) * deg).toBeCloseTo(-142.5, 6)
    expect(dial.airspeed(140) * deg).toBeCloseTo(142.5, 6)
    expect(dial.rpm(1500)).toBeCloseTo(0, 6)
    expect(dial.rpm(3000) * deg).toBeCloseTo(142.5, 6)
    expect(dial.climb(0) * deg).toBeCloseTo(-90, 6)
    expect(dial.climb(1000) * deg).toBeCloseTo(-10, 6)
    expect(dial.climb(-2000) * deg).toBeCloseTo(-250, 6)
    expect(dial.altitude(250) * deg).toBeCloseTo(90, 6)
    expect(dial.thousands(2500) * deg).toBeCloseTo(90, 6)
    expect(dial.oilTemp(150)).toBeCloseTo(0, 6)
    expect(dial.oilPressure(50) * deg).toBeCloseTo(180, 6)
    expect(dial.amps(0)).toBeCloseTo(0, 6)
    expect(dial.amps(30) * deg).toBeCloseTo(60, 6)
  })
})

it('turns the sky pointer with the horizon and keeps the bank scale fixed as the pitch ladder moves', () => {
  // Build the real glass, drum and needle. Only canvas rasterization is stubbed.
  vi.stubGlobal('document', { createElement() {
    const canvas = { width: 0, height: 0 }
    const ctx = new Proxy({ canvas }, {
      get: (obj, key) => Reflect.get(obj, key) ?? (() => ({ addColorStop() {} })),
    })
    return Object.assign(canvas, { getContext: () => ctx })
  } })
  try {
    const panel = new T.Group(), fixed = new T.Group()
    const material = new T.MeshStandardMaterial()
    const apply = gauges(panel, fixed, { rim: material, metal: material, seal: material })
    const drum = panel.getObjectByName('Horizon drum') as T.Mesh<T.CircleGeometry, T.MeshStandardMaterial>
    const pointer = panel.getObjectByName('Bank pointer') as T.Mesh<T.ShapeGeometry>
    const { p, systems } = flight()
    const scale = fixed.children.filter(o => o instanceof T.Mesh && o.geometry instanceof T.BoxGeometry &&
      Math.abs(Math.hypot(o.position.x, o.position.y - drum.position.y) - 0.033) < 1e-5)
    expect(scale).toHaveLength(11)
    const marks = scale.map(o => o.position.clone())
    const tip = new T.Vector3(0, 1, 0)
    for (const [roll, pitch] of [[30, 10], [-45, -15], [0, 0]]) {
      p.bank = roll * rad
      p.pitch = pitch * rad
      apply(p, systems.read, 0)
      expect(pointer.rotation.z).toBeCloseTo(drum.rotation.z, 8)
      expect(pointer.rotation.z).toBeCloseTo(p.bank, 8)
      const direction = tip.clone().applyQuaternion(pointer.quaternion)
      expect(marks.some(m => {
        const ray = m.clone().sub(drum.position)
        ray.z = 0
        return ray.normalize().dot(direction) > 0.99999
      })).toBe(true)
      expect(drum.material.map!.offset.y).toBeCloseTo(0.25 + pitch / 5 * 21 / 512, 7)
      expect(scale.map(o => o.position)).toEqual(marks)
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('the gauges through a take-off and climb', { timeout: 60_000 }, () => {
  it('read airspeed, altitude, climb, rpm, oil, amps and attitude within an instrument’s error', () => {
    const f = flight()
    // Worst disagreement of each needle with the truth, in the gauge's own units.
    const worst: Record<string, number> = {}
    const off = (name: string, error: number) => (worst[name] = Math.max(worst[name] ?? 0, Math.abs(error)))
    const seen = { liftoff: 0, rpm: [Infinity, 0], oilF: [Infinity, 0], psi: [Infinity, 0], amps: [Infinity, -Infinity] }
    let steady = 0,
      trend = 0
    const field = f.p.y
    takeoffAndClimb(f, (phase, p, s) => {
      const n = needles(p, s)
      // Each needle's angle turned back into its gauge's units at the dial's slope there.
      off('airspeed kt', (n.airspeed - dial.airspeed(p.indicated * kt)) / ((285 * rad) / 140))
      off('altimeter ft', (n.altitude - dial.altitude(p.y * ft)) / (2 * Math.PI / 1000))
      off('thousands ft', (n.thousands - dial.thousands(p.y * ft)) / (2 * Math.PI / 10000))
      off('tach rpm', (n.rpm - dial.rpm(p.rpm)) / ((285 * rad) / 3000))
      off('bank deg', (n.bank - p.bank) * deg)
      off('pitch deg', (n.pitch - p.pitch) * deg)
      if (phase === 'climb') {
        seen.liftoff ||= p.indicated * kt
        // The VSI's leak lags a changing climb; once the climb has settled it reads it.
        trend += (p.vy - trend) * (step / 3)
        steady = Math.abs(p.vy - trend) < 0.25 ? steady + step : 0
        if (steady > 6) off('vsi fpm', (n.climb - dial.climb(p.vy * ft * 60)) / ((160 * rad) / 2000))
        seen.rpm = [Math.min(seen.rpm[0], s.rpm), Math.max(seen.rpm[1], s.rpm)]
        const oilF = s.oilTemp * 1.8 + 32
        seen.oilF = [Math.min(seen.oilF[0], oilF), Math.max(seen.oilF[1], oilF)]
        seen.psi = [Math.min(seen.psi[0], s.oilPressure), Math.max(seen.psi[1], s.oilPressure)]
        seen.amps = [Math.min(seen.amps[0], s.ammeter), Math.max(seen.amps[1], s.ammeter)]
        // The engine needles point at what the systems read.
        off('oil temp °F', (n.oilTemp - dial.oilTemp(oilF)) * 1e3)
        off('oil psi', (n.oilPressure - dial.oilPressure(s.oilPressure)) * 1e3)
        off('ammeter A', (n.ammeter - dial.amps(s.ammeter)) * 1e3)
      }
    })
    console.log('gauge errors', JSON.stringify(worst), 'ranges in the climb', JSON.stringify(seen))
    expect(f.p.y - field).toBeGreaterThan(150)
    // The airspeed needle lags the pitot by 0.15 s; under the take-off's acceleration that is
    // about a knot.
    expect(worst['airspeed kt']).toBeLessThan(2)
    expect(worst['altimeter ft']).toBeLessThan(15)
    expect(worst['thousands ft']).toBeLessThan(15)
    expect(worst['vsi fpm']).toBeLessThan(120)
    expect(worst['tach rpm']).toBeLessThan(1)
    expect(worst['bank deg']).toBeLessThan(0.01)
    expect(worst['pitch deg']).toBeLessThan(0.01)
    expect(worst['oil temp °F']).toBeLessThan(1e-6)
    expect(worst['oil psi']).toBeLessThan(1e-6)
    expect(worst['ammeter A']).toBeLessThan(1e-6)
    // The readings themselves are an O-320's at climb power, and the needle turned with them.
    expect(seen.liftoff).toBeGreaterThan(38)
    expect(seen.liftoff).toBeLessThan(55)
    expect(seen.rpm[0]).toBeGreaterThan(2200)
    expect(seen.rpm[1]).toBeLessThan(2700)
    expect(seen.oilF[0]).toBeGreaterThan(75)
    expect(seen.oilF[1]).toBeLessThan(245)
    expect(seen.psi[0]).toBeGreaterThan(60)
    expect(seen.psi[1]).toBeLessThan(95)
    // The alternator carries the lights and charges a little.
    expect(seen.amps[0]).toBeGreaterThan(-1)
    expect(seen.amps[1]).toBeLessThan(10)
    // The climb shows on the VSI as the ~800 ft/min it is, and on the altimeter.
    expect(f.systems.read.climb * ft * 60).toBeGreaterThan(500)
    expect(f.systems.read.altimeter * ft).toBeGreaterThan(500)
  })

  it('keep reading the live systems across a code swap of main.ts', () => {
    // main.ts carries `plane: { ...p }` and `systems.snapshot()` across a hot swap and builds a new
    // plane and systems from them. Before, the gauges read a readout hung on the plane, so the
    // copy brought back the old run's readout and froze the airspeed, tach and oil needles.
    const before = flight()
    takeoffAndClimb(before, () => {}, (p) => p.agl > 60)
    const carried = { plane: { ...before.p }, systems: before.systems.snapshot() }
    expect(Object.values(carried.plane)).not.toContain(before.systems.read)
    const after = flight()
    Object.assign(after.p, carried.plane)
    after.systems.restore(carried.systems)
    // The old run is gone; the new one flies on, pulled back to idle and gliding.
    const a = new Pilot()
    for (let i = 0; i < 20 / step; i++)
      after.tick({ power: -1, pitch: a.airspeed(after.p, 55), roll: a.heading(after.p, 0) })
    const n = needles(after.p, after.systems.read)
    expect(after.systems.rpm).toBeLessThan(1600)
    expect(n.rpm).toBeCloseTo(dial.rpm(after.systems.rpm), 6)
    expect(Math.abs(after.systems.read.indicatedSpeed - after.p.indicated) * kt).toBeLessThan(1)
    expect(n.airspeed).toBeCloseTo(dial.airspeed(after.p.indicated * kt), 2)
    expect(after.systems.read.climb).toBeLessThan(0)
  })
})

describe('pitot icing', { timeout: 60_000 }, () => {
  const air = (temp: number, liquid: number, icingRate: number): Weather => ({
    sample: () => ({ temp, liquid, rain: 0, cloud: liquid }),
    icingRate,
  })
  function cruise(weather: Weather, seconds: number, controls?: Partial<CockpitState>) {
    const systems = createSystems({ weather })
    const plane = { x: 0, y: 600, z: 0, speed: 35, throttle: 0.7, indicated: 33 }
    const c: CockpitState = { ...cockpitState(), ...configurations.running, ...controls }
    systems.reset('running', plane)
    const run = (s: number) => {
      for (let t = 0; t < s; t += step) systems.update(step, plane, c)
    }
    run(seconds)
    return { systems, run, controls: c }
  }
  it('never builds in clear air, freezing or not', () => {
    for (const temp of [15, -5, -20]) {
      const { systems } = cruise(air(temp, 0, 0), 600)
      expect(systems.pitotIce).toBe(0)
      expect(systems.read.indicatedSpeed).toBeCloseTo(33, 3)
    }
  })
  it('blocks in supercooled cloud, drops the needle, and clears with pitot heat or warmer air', () => {
    const cloud = air(-6, 1, 0.006)
    const iced = cruise(cloud, 60)
    expect(iced.systems.pitotBlocked).toBe(true)
    iced.run(30)
    expect(iced.systems.read.indicatedSpeed).toBeLessThan(5)
    // Pitot heat on: clear within about fifteen seconds and the needle comes back.
    iced.controls.pitotHeat = true
    iced.run(15)
    expect(iced.systems.pitotBlocked).toBe(false)
    iced.run(2)
    expect(iced.systems.read.indicatedSpeed).toBeCloseTo(33, 0)
    // With the heat on from the start it never blocks.
    expect(cruise(cloud, 300, { pitotHeat: true }).systems.pitotIce).toBe(0)
    // Without heat, descending into air above freezing melts it within a couple of minutes.
    const thaw = cruise(cloud, 60)
    ;(thaw.systems as unknown as { weather: Weather }).weather = air(4, 0, 0)
    thaw.run(120)
    expect(thaw.systems.pitotBlocked).toBe(false)
  })
  it('shows the ice on the struts and the pitot head', () => {
    const root = new T.Group()
    const ice = airframeIce(root)
    const shown = () => {
      const visible: T.Mesh[] = []
      root.traverseVisible((o) => o instanceof T.Mesh && visible.push(o))
      return visible
    }
    expect(shown()).toHaveLength(0)
    ice.update(0.5, 0.8)
    // Four lift struts and the pitot's cap, thicker as it builds.
    expect(shown()).toHaveLength(5)
    const cap = shown().at(-1)!
    const thin = cap.scale.x
    ice.update(0.5, 1)
    expect(cap.scale.x).toBeGreaterThan(thin)
    ice.dispose()
    expect(root.children).toHaveLength(0)
  })
})
