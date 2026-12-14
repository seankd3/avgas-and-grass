import { describe, expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../src/flight'
import { altitude, clamp, river, strips } from '../src/land'
import { collisions } from '../src/collision'
import { Quaternion, Vector3 } from 'three'
function run(p: Plane, seconds: number, c: Partial<Controls>) {
  for (let i = 0; i < Math.round(seconds / step); i++) p.tick({ ...neutral, ...c })
}
describe('airstrip', () => {
  it('supports an idle plane at rest and a change of wheels without sinking', () => {
    const p = new Plane()
    run(p, 30, {})
    expect(p.speed).toBe(0)
    expect(p.ground).toBe(true)
    const y = p.y
    p.swap()
    expect(p.y).toBeCloseTo(y - 0.15)
    run(p, 1, {})
    expect(p.agl).toBeCloseTo(0)
    expect(p.crash).toBe('')
  })
  it('takes off on both tire types and resets the flight without changing the tires', () => {
    for (const wheels of ['Standard', 'Tundra'] as const) {
      const p = new Plane()
      p.wheels = wheels
      p.reset()
      run(p, 6, { power: 1 })
      run(p, 4, { pitch: 1 })
      expect(p.agl).toBeGreaterThan(5)
      expect(p.z).toBeGreaterThan(-440)
      p.swap()
      expect(p.wheels).toBe(wheels)
      p.reset()
      expect(p.wheels).toBe(wheels)
      expect(p.speed).toBe(0)
      expect(p.agl).toBeCloseTo(0)
    }
  })
  it('keeps both runways level from threshold to threshold', () => {
    for (const s of strips)
      for (let dz = -s.length / 2; dz <= s.length / 2; dz++)
        expect(altitude(s.x, s.z + dz)).toBeCloseTo(s.y)
  })
})
describe('approach and recovery', () => {
  for (const origin of [0, 1])
    for (const wheels of ['Tundra', 'Standard'] as const) {
      it('lands at ' + strips[1 - origin].name + ' with ' + wheels + ' tires', () => {
        const p = new Plane()
        p.wheels = wheels
        p.reset(origin, true)
        run(p, 32, { power: -1, brake: true })
        expect(p.crash).toBe('')
        expect(p.touchdown).toBeGreaterThan(0)
        expect(p.completed).toBe(true)
      })
    }
  it('distinguishes a survivable touchdown on tundra tires from a hard landing', () => {
    const p = new Plane()
    for (const wheels of ['Tundra', 'Standard'] as const) {
      p.wheels = wheels
      p.reset()
      p.ground = false
      p.y += 0.01
      p.vy = -4.3
      p.tick(neutral)
      expect(p.crash).toBe(wheels === 'Standard' ? 'Hard landing' : '')
    }
  })
  it('rejects water landings and allows an immediate retry', () => {
    const p = new Plane()
    p.x = river(-900)
    p.z = -900
    p.y = p.clearance
    p.ground = false
    p.tick(neutral)
    expect(p.crash).toBe('In the river')
    p.reset()
    expect(p.crash).toBe('')
  })
  it('detects a wing clipping a tree that the pilot would miss', async () => {
    const query = await collisions([{ x: 5, z: 0, y: 0, h: 12, w: 1, d: 1 }])
    const pos = new Vector3(0, 2, 0)
    expect(query.blocked(pos)).toBe(false)
    expect(query.hits(pos, new Quaternion())).toBe(true)
    expect(query.hits(pos.setY(15), new Quaternion())).toBe(false)
  })
})

it('flies from the Spruce Creek ramp to a full stop at Otter Bar without a reset', () => {
  const p = new Plane()
  for (let i = 0; i < 90 / step && !p.crash && !p.completed; i++) {
    const seconds = i * step
    // The stick sets pitch rate, so the pilot flies a target climb or descent rate:
    // rotate at 37 kt, hold about 130 ft above the terrain, then glide at idle and flare.
    const approach = p.distance < 850
    const climb = approach ? (p.agl < 4 ? -0.7 : -2.4) : clamp((40 - p.agl) * 0.08, -3, 4)
    p.tick({
      ...neutral,
      power: approach ? -1 : 1,
      pitch: p.ground ? Number(!approach && p.speed > 19) : clamp((climb - p.vy) * 0.5, -1, 1),
      rudder: seconds >= 11 && seconds < 11.21 ? 1 : 0,
      brake: p.ground && p.distance < 190,
    })
  }
  expect(p.crash).toBe('')
  expect(p.airborne).toBeGreaterThan(60)
  expect(p.completed).toBe(true)
})
