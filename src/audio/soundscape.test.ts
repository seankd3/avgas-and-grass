import { describe, expect, it } from 'vitest'
import { bakeCall, bakeSwarm, callers, callRate, variants, type Caller } from './calls'
import { biting, habits, Hush, rounds, willing, type Ground, type Heard, type Scene } from './soundscape'

const lake: Ground = { y: 40, trees: 0, brush: 0, wet: 1, lake: true }
const forest: Ground = { y: 60, trees: 0.7, brush: 0.4, wet: 0.3, lake: false }
const marsh: Ground = { y: 50, trees: 0.1, brush: 0.3, wet: 0.8, lake: false }
// A lake to the west, forest around the listener, marsh to the east.
const ground = (x: number) => (x < -100 ? lake : x > 200 ? marsh : forest)
const calm = (over: Partial<Scene> = {}): Scene => ({ season: 'summer', hour: 5, wind: 1, rain: 0, temp: 14, ...over })
const ear = { x: 0, y: 62, z: 0 }

function listen(hours: number, scene: Scene, { seed = 7, dt = 1 / 30, hush = 0, walk = 0 } = {}) {
  const cycle = rounds(seed, ground), heard: Heard[] = [], at = { ...ear }
  for (let t = 0; t < hours * 3600; t += dt) {
    at.x = walk * t
    cycle.advance(t, 1.5, at, scene, hush, (c) => {
      expect(c.at).toBeGreaterThanOrEqual(t - 0.3)
      heard.push(c)
    })
  }
  return heard
}
const who = (heard: Heard[]) => new Set(heard.map((h) => h.caller))

describe('the round of calls', () => {
  it('is the same for a seed at any frame rate and different for another', () => {
    const a = listen(1, calm(), { dt: 0.1 }), b = listen(1, calm(), { dt: 0.25 }), c = listen(1, calm(), { seed: 8, dt: 0.25 })
    expect(a.length).toBeGreaterThan(20)
    const last = Math.min(a.at(-1)!.at, b.at(-1)!.at)
    const key = (h: Heard[]) => h.filter((x) => x.at < last - 5).sort((x, y) => x.at - y.at)
    expect(key(b)).toEqual(key(a))
    expect(key(c)).not.toEqual(key(a))
  })
  it('keeps a caller on its spot for the whole bout while the listener walks on', () => {
    const loons = listen(3, calm({ hour: 22 }), { dt: 0.25, walk: 0.02 }).filter((h) => h.caller === 'loon')
    expect(loons.length).toBeGreaterThan(6)
    let bout = 1, longest = 1
    for (let i = 1; i < loons.length; i++) {
      if (loons[i].at - loons[i - 1].at < habits.loon.gap[1] + 2.1 && loons[i].spot === loons[i - 1].spot) longest = Math.max(longest, ++bout)
      else bout = 1
      expect(ground(loons[i].spot.x)).toBe(lake)
    }
    expect(longest).toBeGreaterThanOrEqual(2)
  })
  it('changes with the season and the hour', () => {
    const dawn = who(listen(4, calm(), { dt: 0.5 })), winter = who(listen(8, calm({ season: 'winter', hour: 1, temp: -25 }), { dt: 0.5 }))
    expect(dawn).toContain('loon')
    expect(dawn).toContain('thrush')
    for (const gone of ['loon', 'thrush', 'crane', 'chickadee'] as Caller[]) expect(winter).not.toContain(gone)
    expect(winter).toContain('wolf')
    expect(winter).toContain('owl')
    expect(who(listen(4, calm({ hour: 13 }), { dt: 0.5 }))).not.toContain('owl')
  })
  it('falls silent in a gale and in heavy rain', () => {
    expect(listen(2, calm({ wind: 14 }), { dt: 0.5 })).toHaveLength(0)
    expect(listen(2, calm({ rain: 0.8 }), { dt: 0.5 })).toHaveLength(0)
  })
  it('hushes for a gunshot, a bear or an engine and comes back after a while', () => {
    const near = listen(3, calm(), { dt: 0.5, hush: 1 }).filter((h) => h.caller !== 'wolf')
    expect(near).toHaveLength(0)
    const h = new Hush()
    h.startle()
    expect(h.level).toBe(1)
    for (let i = 0; i < 20; i++) h.step(1, 0)
    expect(h.level).toBeGreaterThan(0.5)
    for (let i = 0; i < 160; i++) h.step(1, 0)
    expect(h.level).toBeLessThan(0.02)
    h.step(1, 0.9)
    expect(h.level).toBe(0.9)
  })
  it('does not play a backlog after the game has been stopped', () => {
    const cycle = rounds(3, ground), heard: Heard[] = []
    cycle.advance(0, 1.5, ear, calm(), 0, (c) => heard.push(c))
    cycle.advance(9000, 1.5, ear, calm(), 0, (c) => heard.push(c))
    expect(heard.every((h) => h.at >= 9000 - 0.3 || h.at < 1.5)).toBe(true)
  })
})

it('brings mosquitoes on a warm still evening in wet brush, and nowhere else', () => {
  const evening = calm({ hour: 20, temp: 15, wind: 0.4 })
  expect(biting(evening, marsh)).toBeGreaterThan(0.5)
  expect(biting({ ...evening, wind: 5 }, marsh)).toBe(0)
  expect(biting({ ...evening, temp: 3 }, marsh)).toBe(0)
  expect(biting({ ...evening, season: 'autumn' }, marsh)).toBe(0)
  expect(biting(evening, { ...marsh, y: 1200 })).toBe(0)
  expect(willing('loon', evening)).toBeGreaterThan(0.5)
})

it('bakes every call cleanly: in range, silent at both ends, repeatable, and never the same twice over', () => {
  for (const caller of callers) {
    const all = Array.from({ length: variants }, (_, v) => bakeCall(caller, v))
    expect(bakeCall(caller, 0)).toEqual(all[0])
    expect(all[1]).not.toEqual(all[0])
    for (const data of all) {
      expect(data.length / callRate).toBeGreaterThan(0.3)
      expect(data.length / callRate).toBeLessThan(8)
      expect(Math.abs(data[0])).toBeLessThan(0.01)
      expect(Math.abs(data.at(-1)!)).toBeLessThan(0.01)
      let peak = 0, energy = 0
      for (const s of data) (peak = Math.max(peak, Math.abs(s))), (energy += s * s)
      expect(peak).toBeCloseTo(1)
      expect(Math.sqrt(energy / data.length)).toBeGreaterThan(0.05)
    }
  }
})

it('loops the mosquitoes without a click', () => {
  const data = bakeSwarm(3, 41)
  let step = 0
  for (let i = 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1]))
  expect(Math.abs(data[0] - data.at(-1)!)).toBeLessThanOrEqual(step)
  expect(Math.max(...data.subarray(0, 60000))).toBeGreaterThan(0.1)
})
