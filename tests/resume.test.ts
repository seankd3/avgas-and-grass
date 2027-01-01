import { describe, expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../src/flight'
import { Atmosphere } from '../src/weather/atmosphere'

const controls = (i: number): Controls => ({
  ...neutral, rpm: 2250 + 60 * Math.sin(i / 90),
  pitch: 0.15 * Math.sin(i / 70), roll: 0.2 * Math.sin(i / 110), rudder: 0.1 * Math.sin(i / 50),
})
class Air extends Atmosphere {
  constructor() {
    super()
    this.set({ wx: 5, wz: 2, gust: 2.5, temp: -4 }, 0)
  }
}
function fly(p: Plane, air: Atmosphere, from: number, to: number) {
  for (let i = from; i < to; i++) {
    const points = p.airStations()
    air.advance(step, p, points)
    p.sampleWind(air.wind, (x, y, z) => air.windAt(x, y, z), points)
    p.weather.ice = air.icing
    p.weather.surfaceIce = air.surfaceIce
    p.tick(controls(i))
  }
}
const pose = (p: Plane) => ({
  x: p.x, y: p.y, z: p.z, heading: p.heading, pitch: p.pitch, bank: p.bank, vx: p.vx, vy: p.vy, vz: p.vz,
  rollRate: p.rollRate, pitchRate: p.pitchRate, yawRate: p.yawRate,
})
/** What a reload does: everything passes through JSON into new objects. */
function reload(p: Plane, air: Atmosphere, drop = false) {
  const saved = JSON.parse(JSON.stringify({ plane: p.snapshot(), air: air.carry() }))
  if (drop) delete saved.plane.air
  const q = new Plane(), next = new Air()
  q.restore(saved.plane)
  next.resume(saved.air)
  return [q, next] as const
}

describe('a flight carried over a reload', () => {
  const airborne = () => {
    const p = new Plane()
    p.reset(0, true)
    p.y += 600
    return p
  }
  it.each([['a gusty approach', airborne], ['a roll on the gravel', () => new Plane()]])('goes on exactly: %s', (_, make) => {
    const p = make(), air = new Air()
    air.icing = 0.3
    air.surfaceIce.left = .51
    fly(p, air, 0, 600)
    const [q, next] = reload(p, air)
    const { x, z } = p
    fly(p, air, 600, 1800)
    fly(q, next, 600, 1800)
    expect(Math.hypot(p.x - x, p.z - z)).toBeGreaterThan(5)
    expect(pose(q)).toEqual(pose(p))
  }, 180000)
  it('is jolted when the air around it is left behind', () => {
    const p = airborne(), air = new Air()
    fly(p, air, 0, 1200)
    const [q, next] = reload(p, air, true)
    let kick = 0
    for (let i = 1200; i < 1320; i++) {
      fly(p, air, i, i + 1)
      fly(q, next, i, i + 1)
      kick = Math.max(kick, Math.abs(q.pitchRate - p.pitchRate))
    }
    expect(kick).toBeGreaterThan(0.03)
  })
  it('settles its own air when the airframe has changed', () => {
    const p = airborne(), air = new Air()
    fly(p, air, 0, 600)
    const saved = p.snapshot()
    saved.air.lift.push(1)
    const q = new Plane()
    q.restore(saved)
    fly(q, air, 600, 1200)
    expect(Number.isFinite(q.y)).toBe(true)
    expect(q.crash).toBe('')
  })
})
