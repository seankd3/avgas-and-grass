import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { Plane, neutral, step } from '../src/flight'
import { createTracks } from '../src/fx/tracks'
import type { Air } from '../src/fx/tracks/exposure'
import { Store } from '../src/fx/tracks/store'
import { Exposure } from '../src/fx/tracks/exposure'
import { altitude } from '../src/land'
import { iceSnow, iceSnowLib, inletAt } from '../src/sim/ice'
import { bogged, firm, snowGrip, wallow, type Going } from '../src/sim/soft'
import { contact } from '../src/wilderness/water'
import { baseline, seasonModifiers } from '../src/wilderness/seasons'
import { freshwaterKind, inland } from '../src/worldsim'
import { glsl } from './glsl'
import { lake } from './spots'

const winter = seasonModifiers('winter'), spot = lake(1.5, { x: 13180, z: -12860 })
const cold: Air = { rain: 0, snow: 0, temp: -15, wx: 0, wz: 0 }
const tyre = { width: 0.33, radius: 0.37 }, frozen = { kind: 'ice', compaction: 0 } as const

/** Tracks after a day of snow, and then more weather. */
function after(season = winter, snow = 0.5, wind = 0) {
  const tracks = createTracks(undefined, () => season), eye = new Vector3()
  tracks.update(10000, () => ({ ...cold, snow }), 0, eye)
  if (wind) tracks.update(11440, () => ({ ...cold, wx: wind }), 0, eye)
  return tracks
}
/** Points on the lakes about the nearest one, with the water under each. */
const points: { x: number; z: number; depth: number; inlet: number }[] = []
for (let x = spot.x - 1500; x < spot.x + 1500; x += 13) for (let z = spot.z - 1500; z < spot.z + 1500; z += 13) {
  const depth = inland(x, z)
  if (depth > 0.05 && freshwaterKind(x, z) === 'lake' && altitude(x, z) > 0) points.push({ x, z, depth, inlet: inletAt(x, z) })
}
const share = (fits: (p: (typeof points)[number]) => boolean, among = (_: (typeof points)[number]) => true) => {
  const all = points.filter(among)
  return all.filter(fits).length / all.length
}

it('sweeps part of the ice clear in a wind and piles the rest, and lies even in a calm', () => {
  const on = (p: (typeof points)[number], wind: number) => iceSnow(p.x, p.z, p.depth, p.inlet, 0.1, 0, wind, 0).fresh
  expect(points.length).toBeGreaterThan(500)
  expect(share(p => Math.abs(on(p, 0) - 0.1) < 1e-9)).toBe(1)
  const swept = share(p => on(p, 0.8) < 0.004), deep = share(p => on(p, 0.8) > 0.13)
  console.log('swept', swept, 'drifted', deep)
  expect(swept).toBeGreaterThan(0.1)
  expect(swept).toBeLessThan(0.45)
  expect(deep).toBeGreaterThan(0.15)
})

it('hides overflow near the shore and the creeks only, and only under heavy new snow', () => {
  const flood = (p: (typeof points)[number], fresh: number) => iceSnow(p.x, p.z, p.depth, p.inlet, fresh, 0, 0, 0).flood
  expect(share(p => flood(p, 0.1) > 0)).toBe(0)
  const wet = (p: (typeof points)[number]) => flood(p, 0.3) > 0.5
  const near = share(wet, p => p.depth < 3 && !p.inlet), creek = share(wet, p => p.depth < 3 && p.inlet > 0.5)
  console.log('overflow near shore', near, 'by a creek', creek, 'depths', points.length, share(p => p.depth < 3))
  expect(near).toBeGreaterThan(0.08)
  expect(near).toBeLessThan(0.5)
  expect(creek).toBeGreaterThan(1.3 * near)
  expect(iceSnow(spot.x, spot.z, 8, 1, 0.5, 0, 0, 0).flood).toBe(0)
  // The wind cannot carry off snow that is wet from below.
  for (const p of points.filter(wet)) expect(iceSnow(p.x, p.z, p.depth, p.inlet, 0.3, 0, 1, 0).fresh).toBeGreaterThan(0.1)
})

it('draws the snow on the ice by the same sums that the wheels feel', () => {
  const drawn = glsl(iceSnowLib)
  for (let n = 0; n < points.length; n += 40) {
    const { x, z, depth, inlet } = points[n]
    for (const [fresh, old, bx, bz] of [[0.3, 0, 0, 0], [0.2, 0.3, 0.6, -0.5], [0.05, 0, -0.9, 0.1]]) {
      const want = iceSnow(x, z, depth, inlet, fresh, old, bx, bz), got = drawn.iceSnow([x, z], depth, inlet, fresh, old, [bx, bz])
      ;[want.fresh, want.old, want.flood].forEach((v, k) => expect(got[k]).toBeCloseTo(v, 6))
    }
  }
})

/** A few lakes run downhill at a creek mouth in the survey. An airplane slides there, so stand on level ice. */
const level = (p: (typeof points)[number]) => [-6, 0, 6].every(a => [-6, 0, 6].every(b => {
  const c = contact(p.x + a, p.z + b, winter)
  return c.ice && Math.abs(c.top - contact(p.x, p.z, winter).top) < 0.03
}))
const trap = points.find(p => level(p) && iceSnow(p.x, p.z, p.depth, p.inlet, 0.3, 0, 0, 0).flood > 0.95)!
const sound = points.find(p => level(p) && p.depth > 0.5 && iceSnow(p.x, p.z, p.depth, p.inlet, 0.3, 0, 0, 0).flood === 0)!

it('finds snow, bare ice and slush under the wheels on a frozen lake, and nothing new in other seasons', () => {
  const tracks = after(), at = tracks.at(trap.x, trap.z), dry = tracks.at(sound.x, sound.z)
  expect(dry).toMatchObject({ flood: 0, soak: 0, damp: 0 })
  expect(dry.fresh).toBeCloseTo(tracks.exposure.fresh, 6)
  expect(at.flood).toBeGreaterThan(0.95)
  expect(at.damp).toBeGreaterThan(0.95)
  const windy = after(winter, 0.2, 14)
  expect(points.filter((_, n) => n % 25 === 0).some(p => windy.at(p.x, p.z).fresh === 0)).toBe(true)
  expect(after(baseline).at(trap.x, trap.z)).toMatchObject({ ...firm() })
  expect(after(winter, 0).at(spot.x, spot.z).fresh).toBe(0)
})

it('grabs a wheel in overflow far harder than the snow beside it, and holds it when it has frozen in', () => {
  const snow: Going = { ...firm(), fresh: 0.13 }, slush: Going = { ...snow, damp: 1, flood: 1 }
  const drag = (g: Going) => wallow(3500, tyre, frozen, g).drag / 3500
  console.log('drag over load: snow', drag(snow), 'slush', drag(slush), 'frozen in', drag({ ...slush, held: 1 }))
  expect(wallow(3500, tyre, frozen, firm())).toEqual({ depth: 0, drag: 0 })
  expect(drag(slush)).toBeGreaterThan(1.4 * drag(snow))
  expect(drag({ ...slush, packed: 0.2 })).toBeGreaterThan(0.15)
  expect(drag({ ...slush, held: 1 })).toBe(bogged(tyre))
  expect(wallow(3500, tyre, frozen, slush).depth).toBeCloseTo(0.13, 6)
  // However deep the snow, the propeller stays off the ice.
  expect(wallow(3500, tyre, frozen, { ...slush, fresh: 0.6 }).depth).toBe(0.25)
  expect(snowGrip(snow, 0, true)).toBeGreaterThan(2)
  expect(snowGrip(firm(), 0, true)).toBe(1)
})

it('turns a track across overflow into dark slush, a track beside it into packed snow, and keeps both in a save', () => {
  const tracks = after()
  tracks.print('pilot', trap.x, trap.z, 0, 1)
  tracks.print('pilot', sound.x, sound.z, 0, 1)
  const marks = (s: Store) => [...s.cells.values()].flat().map(m => m.ground).sort()
  expect(marks(tracks.store)).toEqual(['slush', 'snow'])
  const back = new Store(new Exposure())
  back.restore(tracks.store.serialize())
  expect(marks(back)).toEqual(['slush', 'snow'])
  expect(tracks.walk(trap.x, trap.z, 0).on).toBe('mud')
  expect(tracks.walk(trap.x, trap.z, 0).pace).toBeLessThan(tracks.walk(sound.x, sound.z, 0).pace)
})

it('freezes to the wheels of an airplane left standing in it, and not to one that stands on sound ice', { timeout: 60_000 }, () => {
  const stand = (where: { x: number; z: number }) => {
    const tracks = after(), p = new Plane(() => winter), eye = new Vector3()
    p.place(where.x, where.z, 0)
    const quiet = () => { for (let n = 0; n < 2 / step; n++) { p.tick({ ...neutral, rpm: 0, engine: 0 }); tracks.wheels(p, pose(p)) } }
    quiet()
    const soon = p.going[0].held
    tracks.update(tracks.exposure.minutes + 180, () => cold, 0, eye)
    quiet()
    return { soon, later: p.going[0].held, sunk: p.sunk[0], still: p.groundSpeed, level: contact(where.x, where.z, winter).top }
  }
  const wet = stand(trap), dry = stand(sound)
  expect(wet.soon).toBe(0)
  expect(wet.later).toBeGreaterThan(0.8)
  expect(wet.sunk).toBeGreaterThan(0.12)
  expect(wet.still).toBeLessThan(0.05)
  expect(dry.later).toBe(0)
})
function pose(p: Plane) {
  return { position: new Vector3(p.x, p.y, p.z), quaternion: { x: 0, y: 0, z: 0, w: 1 } as never }
}
