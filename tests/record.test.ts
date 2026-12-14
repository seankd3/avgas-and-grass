import { describe, expect, it } from 'vitest'
import { Plane } from '../src/flight'
import { sample } from '../src/record/recorder'

describe('flight recorder', () => {
  it('samples the airplane and the pilot view in the replay format', () => {
    const p = new Plane()
    p.reset(0)
    p.speed = 31.123456
    p.heading = 0.1234567
    const s = sample({ p, mode: 'flight', modal: '', cockpit: true, orbit: 0.5, tilt: -0.1, lens: 84, binoculars: false }, 1734147123456.78)
    expect(s).toMatchObject({ t: 1734147123456.8, x: 0, speed: 31.123, heading: 0.12346, ground: true, cockpit: true, orbit: 0.5, lens: 84 })
    expect(Object.keys(s)).toEqual(
      expect.arrayContaining(['x', 'y', 'z', 'heading', 'pitch', 'bank', 'speed', 'throttle', 'orbit', 'tilt', 'lens', 'binoculars']),
    )
  })
})
