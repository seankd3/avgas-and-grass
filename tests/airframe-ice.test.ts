import { expect, it } from 'vitest'
import { Plane, neutral, rad, step } from '../src/flight'
import { Aero, type AeroInput } from '../src/sim/aero'
import { airAt } from '../src/sim/air'
import { Atmosphere, presets } from '../src/weather/atmosphere'
import { TapeRecorder, replay } from '../src/record/tape'

it('collects droplets at the wing that meets a cloud edge and keeps them on leaving it', () => {
  const p = new Plane(), air = new Atmosphere()
  air.set({ ...presets.clear, temp: 1, mist: 0 }, 0)
  p.speed = 35
  p.y = air.conditions.base + 170
  p.pitch = p.bank = p.heading = 0
  // A steep edge of the actual cloud volume. Hold the probes here to
  // isolate accretion from the turn through the cloud.
  p.x = -6828
  p.z = 567
  const points = p.airStations()
  expect(air.sample(points.left).cloud).toBe(1)
  expect(air.sample(points.right).cloud).toBe(0)
  expect(air.sample(p).cloud).toBe(0)
  air.advance(60, p, p.airStations())
  expect(air.surfaceIce.left).toBeGreaterThan(.23)
  expect(air.surfaceIce.right).toBe(0)
  expect(air.icing).toBe(0)
  const saved = air.carry()
  air.set({ ...presets.clear, temp: -6, cover: 0, mist: 0 }, 0)
  air.advance(40, p, p.airStations())
  expect(air.surfaceIce).toEqual(saved.surfaceIce)
  air.set({ temp: 25 }, 0)
  air.advance(120, p, p.airStations())
  expect(air.surfaceIce.left).toBe(0)
  air.resume(JSON.parse(JSON.stringify(saved)))
  expect(air.surfaceIce.left).toBeGreaterThan(.23)
  air.resetAircraft()
  expect(air.surfaceIce.left).toBe(0)
  air.resume({ icing: .38 })
  expect(Object.values(air.surfaceIce)).toEqual([.38, .38, .38, .38])
})

it('resumes under the same moving cloud after a save', () => {
  const p = new Plane(), air = new Atmosphere()
  p.y = 1690
  p.speed = 34
  const conditions = { ...presets.clear, wx: -7, wz: 3, temp: 1 }
  air.set(conditions, 0)
  air.advance(31, p, p.airStations())
  const resumed = new Atmosphere()
  resumed.set(conditions, 0)
  resumed.resume(JSON.parse(JSON.stringify(air.carry())))
  expect(resumed.driftX).toBe(air.driftX)
  expect(resumed.driftZ).toBe(air.driftZ)
  for (let i = 0; i < 100; i++) {
    p.z -= 3
    air.advance(.1, p, p.airStations())
    resumed.advance(.1, p, p.airStations())
    expect(resumed.surfaceIce).toEqual(air.surfaceIce)
  }
})

it('lets a roof shield just part of the airframe and the pitot independently', () => {
  const p = new Plane(), air = new Atmosphere()
  p.pitch = p.bank = p.heading = p.x = p.z = 0
  p.y = 20
  p.speed = 0
  air.set({ ...presets.clear, cover: 0, temp: -7, mist: 0, rain: 1 }, 0)
  // The left wing and its pitot are outside the door.
  const roof = { kind: 'hangar' as const, x: 4, y: 0, z: 0, halfX: 5, halfZ: 10, top: 23, floor: 19, yaw: 0 }
  air.shelters.fixed = [roof]
  air.advance(60, p, p.airStations())
  expect(air.surfaceIce.left).toBeGreaterThan(0)
  expect(air.pitotRate).toBeGreaterThan(0)
  expect(air.icingRate + air.surfaceIce.right + air.surfaceIce.root + air.surfaceIce.tail).toBe(0)
  roof.halfX = 7
  air.advance(60, p, p.airStations())
  expect(air.pitotRate).toBe(0)
  expect(air.surfaceIce.left).toBeGreaterThan(.09)
})

it('keeps dry falling snow on the glass without coating the wings or blocking the pitot', () => {
  const p = new Plane(), air = new Atmosphere()
  air.set({ ...presets.snow, mist: 0, cover: 0, base: 600 }, 0)
  p.y = 200
  p.speed = 32
  air.advance(80, p, p.airStations())
  expect(air.slush).toBeGreaterThan(.5)
  expect(air.icing + air.pitotRate).toBe(0)
  expect(Object.values(air.surfaceIce)).toEqual([0, 0, 0, 0])
})

it('drops the iced wing first and reverses the roll moment with mirrored exposure', () => {
  const p = new Plane()
  function forces(left: number, right: number, tail = 0) {
    const aero = new Aero(p.craft)
    const input: AeroInput = {
      velocity: [26, -26 * Math.tan(13 * rad), 0], rates: [0, 0, 0], cg: [p.cg[0], p.cg[1], 0], air: airAt(0),
      ice: 0, surfaceIce: { root: 0, left, right, tail }, omega: 0, dt: 0,
      surfaces: { flap: 0, trim: 0, elevator: 0, aileron: 0, rudder: 0 },
    }
    for (let i = 0; i < 24; i++) aero.evaluate(input)
    const o = aero.evaluate(input)
    return { lift: o.force[1], roll: o.moment[0], pitch: o.moment[2], left: o.buffetLeft, right: o.buffetRight }
  }
  const clear = forces(0, 0), left = forces(1, 0), right = forces(0, 1), tail = forces(0, 0, 1)
  console.log('ice at 13 degrees, N and Nm', { clear, left, right, tail })
  expect(left.lift).toBeLessThan(clear.lift)
  expect(left.roll).toBeLessThan(clear.roll)
  expect(right.roll).toBeGreaterThan(clear.roll)
  expect(left.roll - clear.roll).toBeCloseTo(clear.roll - right.roll, 6)
  expect(left.left).toBeGreaterThan(left.right)
  expect(right.right).toBeGreaterThan(right.left)
  expect(tail.pitch).not.toBeCloseTo(clear.pitch, 3)
})

it('records changing wing loads and the return to uniform airframe ice', () => {
  const p = new Plane()
  p.reset(0, true)
  p.y += 500
  const tape = new TapeRecorder(p)
  for (let i = 0; i < 180; i++) {
    if (i < 120) p.weather.surfaceIce = { left: i * step, right: .02, root: .1, tail: .3 }
    else delete p.weather.surfaceIce
    tape.before(p, neutral)
    p.tick(neutral)
    tape.after(p)
  }
  expect(replay(JSON.parse(JSON.stringify(tape.tape)))).toBeUndefined()
})
