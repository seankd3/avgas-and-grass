import { afterEach, describe, expect, it, vi } from 'vitest'
import { Plane, step } from '../src/flight'
import { Pace, Recorder, sample } from '../src/record/recorder'
// @ts-ignore The replay tools are plain JavaScript.
import { at, duration, flights, parseTrack } from '../tools/evolution/track.mjs'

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

/** A straight run at `speed` m/s drawn in frames of the given lengths, recorded as the game does it. */
function record(frames: number[], speed: number) {
  const pace = new Pace(), lines: string[] = []
  let wall = 1e12, lag = 0, x = 0
  for (const ms of frames) {
    wall += ms
    for (lag += Math.min(100, ms) / 1000; lag >= step; lag -= step) {
      x += speed * step
      const t = pace.step(wall)
      if (t !== undefined) lines.push(JSON.stringify({ t, x, y: 0, z: 0, vx: speed, vy: 0, vz: 0 }))
    }
  }
  return { wall, all: flights(parseTrack(lines.join('\n'))) as { x: number; t: number; time: number }[][] }
}
const uneven = Array.from({ length: 1500 }, (_, i) => [9, 31, 17, 24, 12][i % 5])

describe('recorded time', () => {
  it('plays back at a steady speed however unevenly the flight was drawn', () => {
    const { all, wall } = record(uneven, 35)
    expect(all).toHaveLength(1)
    const flight = all[0]
    for (let t = 1; t < duration(flight) - 1; t += 1 / 60)
      expect((at(flight, t + 1 / 60).x - at(flight, t).x) * 60).toBeCloseTo(35, 1)
    expect(Math.abs(flight.at(-1)!.t - wall)).toBeLessThan(100) // still beside the voice notes
  })
  it('follows the clock again after a pause and a stall', () => {
    const { all, wall } = record([...uneven, 60000, ...uneven], 35)
    const flight = all[0]
    expect(all).toHaveLength(1)
    expect(Math.abs(flight.at(-1)!.t - wall)).toBeLessThan(100)
    expect(duration(flight)).toBeCloseTo(flight.at(-1)!.x / 35, 0)
  })
})

describe('sending the track', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('sends a long outage in pieces, keeping each until the server has it', async () => {
    const lines = Array.from({ length: 5200 }, (_, t) => JSON.stringify({ t }))
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => (k === 'gg-track-pending' ? JSON.stringify(lines) : 'track'), setItem() {}, removeItem() {} })
    vi.stubGlobal('addEventListener', () => {})
    vi.stubGlobal('setInterval', () => 0)
    const got: string[] = [], sizes: number[] = []
    let up = false
    vi.stubGlobal('fetch', async (_: string, { body }: { body: string }) => {
      const part = body.split('\n')
      if (!up && sizes.length) throw new Error('down')
      sizes.push(part.length)
      got.push(...part)
      return { ok: true }
    })
    const r = new Recorder()
    await r.post()
    expect(got).toHaveLength(2000)
    up = true
    await r.post()
    expect(got).toEqual(lines)
    expect(Math.max(...sizes)).toBe(2000)
  })
})
