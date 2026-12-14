import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { aimAssist, assist } from './look'
import { spotter, spotting, type Sighting } from './spotter'

// One animal walking across the view, 100 m ahead of an eye at the origin looking north (-z).
function field() {
  const animal = { p: new T.Vector3(0, 0, -100), gone: false }
  const source: Sighting = {
    sight(origin, range, visit) {
      if (!animal.gone && animal.p.distanceTo(origin) < range) visit(animal, animal.p, 0.6, true)
    },
    locate(key, out) {
      if (key !== animal || animal.gone) return false
      out.copy(animal.p)
      return true
    },
  }
  return { animal, source }
}
const eye = new T.Vector3()
const bearing = (p: T.Vector3) => Math.atan2(p.x, -p.z)

describe('binocular lock', () => {
  it('locks onto the animal under the dot and keeps it centred as it runs', () => {
    const { animal, source } = field()
    let open = true
    const spot = spotter(() => open)
    const view = { yaw: 0.03, pitch: 0 }
    expect(spot.can([source], eye, 0.5, 0)).toBe(false) // nowhere near the dot
    expect(spot.lock([source], eye, view.yaw, view.pitch)).toBe(true)
    // Locking on eases across rather than jumping.
    spot.follow(view, eye, 0, 0, 0, 1 / 30)
    expect(view.yaw).toBeGreaterThan(0.005)
    let worst = 0
    for (let i = 0; i < 90; i++) {
      animal.p.x += 10 / 30 // a running moose, 10 m/s across the view
      expect(spot.follow(view, eye, 0, 0, 0, 1 / 30)).toBe(true)
      if (i > 20) worst = Math.max(worst, Math.abs(view.yaw - bearing(animal.p)))
    }
    // Under a fifth of a degree behind at a run.
    expect(worst).toBeLessThan(0.0035)
    // At 15 fps too.
    for (let i = 0; i < 30; i++) {
      animal.p.x += 10 / 15
      spot.follow(view, eye, 0, 0, 0, 1 / 15)
    }
    expect(Math.abs(view.yaw - bearing(animal.p))).toBeLessThan(0.006)
    // Losing sight of it for a moment is fine; for longer, the lock lets go.
    open = false
    for (let i = 0; i < 10; i++) expect(spot.follow(view, eye, 0, 0, 0, 1 / 30)).toBe(true)
    for (let i = 0; i < 20; i++) spot.follow(view, eye, 0, 0, 0, 1 / 30)
    expect(spot.locked).toBe(false)
  })

  it('lets the stick nudge the view around the animal, and a flick break it', () => {
    const { animal, source } = field()
    const spot = spotter(() => true)
    const view = { yaw: 0, pitch: 0 }
    spot.lock([source], eye, 0, 0)
    for (let i = 0; i < 60; i++) spot.follow(view, eye, 0.02, 0, 0.5, 1 / 30)
    const off = view.yaw - bearing(animal.p)
    expect(off).toBeGreaterThan(spotting.offset * 0.9)
    expect(off).toBeLessThan(spotting.offset + 1e-6)
    expect(spot.follow(view, eye, 0.2, 0, 1, 1 / 30)).toBe(false)
    expect(spot.locked).toBe(false)
  })

  it('ignores a stick already held hard while locking, and lets go when the animal is gone', () => {
    const { animal, source } = field()
    const spot = spotter(() => true)
    const view = { yaw: 0, pitch: 0 }
    spot.lock([source], eye, 0, 0)
    expect(spot.follow(view, eye, 0.1, 0, 0.95, 1 / 30)).toBe(true)
    animal.gone = true
    expect(spot.follow(view, eye, 0, 0, 0, 1 / 30)).toBe(false)
  })
})

describe('aim assist', () => {
  const at = (x: number, z: number) => [{ x, y: 0, z, radius: 0.5 }]
  it('slows the view over an animal and not away from it', () => {
    const over = aimAssist(eye, 0, 0, at(0, -30), 0.01, 0, 0)
    expect(over.scale).toBeCloseTo(1 - assist.friction[0], 5)
    expect(aimAssist(eye, 0, 0, at(0, -30), 0.01, 0, 1).scale).toBeCloseTo(1 - assist.friction[1], 5)
    expect(aimAssist(eye, 0, 0, at(20, -30), 0.01, 0, 1).scale).toBe(1)
  })
  it('draws the view toward an animal only while the stick is turning', () => {
    // An animal just right of the dot, the stick turning right.
    const x = Math.tan(0.03) * 30
    const toward = aimAssist(eye, 0, 0, at(x, -30), 0.01, 0, 1)
    expect(toward.yaw).toBeGreaterThan(0)
    expect(toward.yaw).toBeLessThanOrEqual(0.01 * assist.magnetism[1] + 1e-9)
    expect(aimAssist(eye, 0, 0, at(x, -30), 0, 0, 1).yaw).toBe(0)
    // Turning away from it, there is no pull.
    expect(aimAssist(eye, 0, 0, at(x, -30), -0.01, 0, 1).yaw).toBe(0)
  })
})
