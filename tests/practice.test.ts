import { Pilot, land } from './pilot'
import { expect, it } from 'vitest'
import { Plane, neutral, step } from '../src/flight'
import { localPoint, strips } from '../src/land'
import { cockpitState, type CockpitState } from '../src/cockpit/interaction'
import { configurations, createSystems } from '../src/systems'
import { Atmosphere } from '../src/weather/atmosphere'
import { Practice, runwayPosition } from '../src/record/practice'
import type { Store } from '../src/ui/store'

function approach(store?: Store) {
  const p = new Plane(), air = new Atmosphere()
  air.followFront({ ...air.conditions, wx: 2, wz: 1, gust: 2.1, temp: -4 }, false, 4, 29.62)
  const systems = createSystems({ weather: air })
  const controls: CockpitState = Object.assign(cockpitState(), configurations.running)
  p.reset(0, true)
  p.y += 200
  systems.reset('running', p)
  let freight = ['mail']
  const lesson = new Practice(p, systems, air, controls, () => freight, store)
  function fly(n: number) {
    for (let i = 0; i < n; i++) {
      air.advance(step, p)
      systems.update(step, p, controls)
      p.sampleWind(air.wind, (x, y, z) => air.windAt(x, y, z))
      p.weather.waves = () => {}
      p.weather.ice = air.icing
      p.tick({ ...neutral, engine: systems.power, rpm: systems.rpm })
      lesson.advance(0.25)
    }
  }
  return { lesson, p, air, systems, controls, fly, displace: () => { freight = ['drum'] } }
}

it('reflies gusts, pressure changes and engine state after a crash and discards the abandoned future', () => {
  const { lesson, p, air, systems, controls, fly, displace } = approach()
  fly(7 * 120)
  const checkpoint = lesson.choices().get(5)
  expect(checkpoint?.tick).toBe(240)
  const trace = JSON.parse(lesson.export())
  const pose = [p.x, p.y, p.z, p.pitch, p.bank, p.rpm, systems.fuel.left, air.altimeter]
  p.crash = 'wreck'
  p.damage.parts.engine = 1
  controls.mags = 'OFF'
  systems.fuel.left = 0
  air.set('snow', 0)
  displace()
  expect(lesson.rewind(checkpoint)).toEqual({ rudder: 0.25, shifted: ['mail'] })
  expect(p.crash).toBe('')
  expect(p.damage.parts.engine).toBe(0)
  expect(controls.mags).toBe(configurations.running.mags)
  expect(air.automatic(false)).toBe(true)
  expect(JSON.parse(lesson.export()).samples).toHaveLength(20)
  fly(5 * 120)
  expect([p.x, p.y, p.z, p.pitch, p.bank, p.rpm, systems.fuel.left, air.altimeter]).toEqual(pose)
  expect(JSON.parse(lesson.export()).samples).toEqual(trace.samples)
  lesson.rewind()
  expect(lesson.seconds).toBe(0)
  expect(lesson.choices().size).toBe(0)
  expect(JSON.parse(lesson.export()).samples).toHaveLength(0)
}, 60000)

it('sets up both ends of every surveyed strip and honors one-way approaches', () => {
  const p = new Plane()
  for (const [field, s] of strips.entries()) for (const reverse of [true, false]) {
    p.reset(0, true, { field, reverse })
    const sign = reverse && !s.oneWay ? -1 : 1
    expect(p.target).toBe(s)
    expect(Math.cos(p.heading - s.heading)).toBeCloseTo(sign)
    expect(p.agl, s.name + ' ' + sign).toBeGreaterThan(3)
    const { along, across } = runwayPosition(s, p.x, p.z, sign)
    expect(along).toBeCloseTo(-700)
    expect(across).toBeCloseTo(0)
    const point = localPoint(s, sign * 5, sign * (s.length / 2 - 25))
    const at = runwayPosition(s, point.x, point.z, sign)
    expect(at.along).toBeCloseTo(25)
    expect(at.across).toBeCloseTo(5)
  }
}, 60000)

it('retains first contact, peaks per wheel and one log entry per attempt even after a bounce', () => {
  let value = '[]'
  const { lesson, p, systems } = approach({ getItem: () => value, setItem: (_, v) => { value = v }, removeItem() {} })
  Object.assign(p, localPoint(p.target, -3, p.target.length / 2 - 42), { ground: true, touchdown: 1.6, vx: 12, vy: 0, vz: 0 })
  p.wheelContacts[0].load = 6000
  lesson.advance(0)
  p.ground = false
  for (let i = 0; i < 30; i++) lesson.advance(0)
  p.ground = true
  p.wheelContacts[0].load = 3000
  p.wheelContacts[1].load = 5000
  p.wheelContacts[2].load = 2000
  for (let i = 0; i < 120; i++) lesson.advance(0)
  p.vx = 0
  lesson.advance(0)
  expect(lesson.stopped).toBe(true)
  lesson.record()
  const result = lesson.detail()
  expect(result).toContain('42 m past the threshold, 3.0 m left')
  expect(result).toContain('12 m on the surface, 1 repeat')
  expect(result).toContain('6.0 / 5.0 / 2.0')
  systems.fuel.left = 0
  lesson.record()
  expect(lesson.detail()).toBe(result)
  expect(lesson.history()).toHaveLength(1)
  for (let i = 0; i < 24; i++) {
    lesson.rewind()
    p.crash = 'Impact ' + i
    lesson.record()
  }
  expect(lesson.history()).toHaveLength(20)
  expect(lesson.history()[0]).toContain('Impact 23')
  value = 'invalid'
  expect(lesson.history()).toEqual([])
})

it('limits samples to two minutes, offers the last minute and tolerates blocked storage', () => {
  const { lesson } = approach({ getItem: () => null, setItem: () => { throw Error('full') }, removeItem() {} })
  for (let i = 0; i < 125 * 120; i++) lesson.advance(0)
  expect([...lesson.choices().keys()]).toEqual([5, 15, 30, 60])
  const { samples } = JSON.parse(lesson.export())
  expect(samples).toHaveLength(1200)
  expect(samples[0].tick).toBe(612)
  lesson.record()
  lesson.rewind()
  expect(lesson.history()).toEqual([])
})

it('steps through the last approach without moving the airplane and compares the same instant after rewind', () => {
  const { lesson, p } = approach()
  expect(lesson.review()).toBeUndefined()
  for (let i = 0; i < 600; i++) lesson.advance(0)
  p.ground = true
  for (let i = 0; i < 60; i++) lesson.advance(0)
  const before = lesson.review()!
  expect(before.at).toBe(before.touch)
  expect(before.text).toContain('Contact')
  expect(lesson.review(-5)?.at).toBe(0)
  expect(lesson.review(999)?.at).toBe(54)
  expect(lesson.seconds).toBe(5.5)
  lesson.rewind()
  p.y += 2
  for (let i = 0; i < 12; i++) lesson.advance(0)
  expect(lesson.review()?.text).toContain('+2.0 m height')
  expect(lesson.seconds).toBe(0.1)
})

it('a physical throttle holds its selected position and the keyboard can still take over when released', () => {
  const p = new Plane()
  p.tick({ ...neutral, throttle: 0.64 })
  expect(p.throttle).toBe(0.64)
  p.tick({ ...neutral, throttle: 0.64, power: 1 })
  expect(p.throttle).toBe(0.64)
  p.tick({ ...neutral, power: -1 })
  expect(p.throttle).toBeLessThan(0.64)
})

it('repeats an actual landing through full stop with identical contact locations, wheel loads and rollout', () => {
  const p = new Plane(), pilot = new Pilot()
  p.reset(0, true)
  const lesson = new Practice(p, createSystems(), new Atmosphere(), cockpitState(), () => [])
  const input = []
  while (!p.crash && !p.completed && input.length < 60 / step) {
    const c = land(p, pilot)
    input.push(c)
    p.tick(c)
    lesson.advance(c.rudder)
  }
  expect(p.completed).toBe(true)
  expect(lesson.stopped).toBe(true)
  lesson.record()
  const first = JSON.parse(lesson.export())
  expect(first.landing.touch.along).toBeGreaterThan(0)
  expect(first.landing.left).toBeGreaterThan(0)
  expect(first.landing.right).toBeGreaterThan(0)
  expect(first.landing.roll).toBeGreaterThan(10)
  const beforeLanding = lesson.choices().get(30) ?? [...lesson.choices().values()].at(-1)
  expect(beforeLanding).toBeDefined()
  lesson.rewind(beforeLanding)
  expect(p.ground).toBe(false)
  for (const c of input.slice(beforeLanding!.tick)) {
    p.tick(c)
    lesson.advance(c.rudder)
  }
  expect(p.completed).toBe(true)
  lesson.record()
  expect(JSON.parse(lesson.export()).landing).toEqual(first.landing)
  expect(lesson.detail()).toEqual(first.summary)
}, 90000)
