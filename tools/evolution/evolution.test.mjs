import { describe, expect, it } from 'vitest'
import { at, flights, parseTrack, pickFlight, segments, spread } from './track.mjs'
import { idTime, landedBefore, savedAt, schedule, videoTime } from './timeline.mjs'
import { replay } from './replay.mjs'

const line = (t, x, more = {}) => JSON.stringify({ t, x, y: 50, z: -x, heading: 0, ...more })

describe('flight tracks', () => {
  it('parses lines in time order and skips broken or repeated ones', () => {
    const text = [line(2000, 2), '{"t":', line(1000, 1), '', line(1000, 9), line(3000, 3)].join('\n')
    expect(parseTrack(text).map((s) => s.x)).toEqual([1, 2, 3])
  })

  it('shrinks pauses and splits a flight where the airplane jumps', () => {
    const samples = parseTrack(
      [line(0, 0), line(33, 1), line(5033, 2), line(5066, 3), line(5100, 400), line(5133, 401)].join('\n'),
    )
    const all = flights(samples)
    expect(all.map((f) => f.length)).toEqual([4, 2])
    expect(all[0].map((s) => +s.time.toFixed(3))).toEqual([0, 0.033, 0.066, 0.099])
    expect(pickFlight(all).length).toBe(4)
    expect(pickFlight(all, '1')[0].x).toBe(400)
  })

  it('interpolates through samples and turns the short way across north', () => {
    const flight = flights(
      parseTrack(
        [
          line(0, 0, { heading: 6.2, ground: true }),
          line(33, 10, { heading: 0.05, ground: false }),
          line(66, 20, { heading: 0.2, ground: false }),
        ].join('\n'),
      ),
    )[0]
    expect(at(flight, 0.033).x).toBeCloseTo(10)
    expect(at(flight, 0.0165).x).toBeCloseTo(5)
    const h = at(flight, 0.0165).heading
    expect(h).toBeGreaterThan(6.2)
    expect(h).toBeLessThan(2 * Math.PI + 0.05)
    expect(at(flight, 0.0165).ground).toBe(true)
    expect(at(flight, 0.05).ground).toBe(false)
    expect(at(flight, -3).x).toBe(0)
    expect(at(flight, 9).x).toBe(20)
  })

  it('splits the video into segments that cover every frame once, plus crossfade overlap', () => {
    const s = segments(7, 1000, 30)
    expect(s.reduce((n, x) => n + x.frames, 0)).toBe(1000)
    expect(s.every((x, i) => i === 0 || x.first === s[i - 1].first + s[i - 1].frames)).toBe(true)
    expect(s.map((x) => x.extra)).toEqual([30, 30, 30, 30, 30, 30, 0])
  })

  it('spreads a pick of commits across history, keeping the first and last', () => {
    const list = Array.from({ length: 46 }, (_, i) => i)
    expect(spread(list, 6)).toEqual([0, 9, 18, 27, 36, 45])
    expect(spread(list, 0)).toHaveLength(46)
  })
})

describe('replay build', () => {
  const plugin = replay()
  it('hands the flight model to the replay and lets the track steer the camera', () => {
    const flight = plugin.transform('export class Plane { tick() {} }', '/x/src/flight.ts').code
    expect(flight).toContain('__ggReplay?.install(Plane)')
    const main = plugin.transform('let orbit = 0\nfunction updateCamera() {\n  orbit += 1\n}', '/x/src/main.ts').code
    expect(main).toMatch(/function updateCamera\(\) \{\{const v=globalThis.__ggReplay\?\.state;/)
    expect(plugin.transform('export const a = 1', '/x/src/land.ts')).toBeUndefined()
    expect(plugin.transform('export class Plane {}', '/x/node_modules/y/index.js')).toBeUndefined()
  })
})

describe('time-lapse and clips', () => {
  it('reads times from the game ids', () => {
    expect(new Date(idTime('tl-2026-12-14T03-17-21-275Z')).toISOString()).toBe('2026-12-14T03:17:21.275Z')
    expect(idTime('nope')).toBeNaN()
  })

  it('places a moment at the first frame taken at or after it', () => {
    const frames = [0, 8000, 16000, 24000]
    expect(videoTime(frames, 7000, 8)).toBe(1 / 8)
    expect(videoTime(frames, 8000, 8)).toBe(1 / 8)
    expect(videoTime(frames, 99999, 8)).toBe(4 / 8)
  })

  it('queues captions on one line and drops the ones that fall too far behind', () => {
    const shown = schedule(
      [
        { v: 0, text: 'a'.repeat(32) },
        { v: 0.5, text: 'short' },
        { v: 0.6, text: 'late' },
        { v: 9, text: 'later' },
      ],
      { min: 1.6, max: 4, lag: 2 },
    )
    expect(shown.map((e) => [e.text.length, e.start, e.end])).toEqual([
      [32, 0, 2],
      [5, 2, 3.6],
      [5, 9, 10.6],
    ])
  })

  it('matches a saved clip to the commit that landed before it started', () => {
    expect(new Date(savedAt('Replay_2026-12-13_21-38-29.mp4')).getHours()).toBe(21)
    const list = [{ at: 1 }, { at: 5 }, { at: 9 }]
    expect(landedBefore(list, 6)).toBe(list[1])
    expect(landedBefore(list, 0)).toBeUndefined()
  })
})
