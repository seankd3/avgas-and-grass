import { describe, expect, it } from 'vitest'
import { Plane, neutral, step } from '../src/flight'
import { Vector3 } from 'three'
import { altitude, strips } from '../src/land'
import { createTracks } from '../src/fx/tracks'
import { baseline } from '../src/wilderness/seasons'
import { Exposure, type Air } from '../src/fx/tracks/exposure'
import { Store } from '../src/fx/tracks/store'
import { bogged, firm, press, trudge, wallow, type Going } from '../src/sim/soft'
import { takeoffRoll, cub, stock } from '../src/career/loadsheet'
import { run } from './pilot'

const main = { width: 0.33, radius: 0.37 }, sole = { length: 0.3, width: 0.11 }
const turf = { kind: 'tundra', compaction: 0, moisture: 0 } as const, packed = { kind: 'gravel', compaction: 0.92, moisture: 0 } as const
const snow = (fresh: number, more: Partial<Going> = {}): Going => ({ ...firm(), fresh, ...more })
const mud = (soak: number): Going => ({ ...firm(), soak })

/** Rolling on the home strip with the engine stopped, or at full throttle from rest. */
function strip(going: Going, seconds: number, from = 0, power = 0, cargoKg = 0) {
  const p = new Plane()
  if (cargoKg) p.setLoad({ baggage: cargoKg })
  p.going = [{ ...going }, { ...going }, { ...going }]
  run(p, 2, { rpm: 0, engine: 0 })
  const y = p.y, x = p.x, z = p.z
  p.vx = from * Math.sin(p.heading)
  p.vz = -from * Math.cos(p.heading)
  const h = p.heading
  // The ground covered by lift-off speed, 18 m/s.
  let off = Infinity
  for (let i = 0; i < seconds / step; i++) {
    p.tick({ ...neutral, ...(power ? { power: 1, pitch: p.speed < 12 ? 0.4 : 0.15 } : { rpm: 0, pitch: 1 }), rudder: Math.max(-1, Math.min(1, -4 * (p.heading - h) - p.yawRate)) })
    if (power && p.speed > 18) { off = Math.hypot(p.x - x, p.z - z); break }
  }
  return { p, rest: y, run: Math.hypot(p.x - x, p.z - z), off }
}

describe('snow and mud under a wheel', () => {
  it('leaves dry bare ground exactly as it was', () => {
    expect(wallow(3500, main, turf, firm())).toEqual({ depth: 0, drag: 0 })
  })
  it('holds back harder the deeper the snow and the wetter the soil', () => {
    const drag = (g: Going, on: Parameters<typeof wallow>[2] = turf) => wallow(3500, main, on, g).drag / 3500
    expect(drag(snow(0.03))).toBeLessThan(0.05)
    expect(drag(snow(0.15))).toBeGreaterThan(0.08)
    expect(drag(snow(0.6))).toBeGreaterThan(0.3)
    const tail = { width: 0.05, radius: 0.1 }
    for (const load of [500, 3500, 9000]) expect(wallow(load, tail, turf, snow(0.6)).drag).toBeLessThanOrEqual(bogged(tail) * load)
    expect(drag(mud(0.4))).toBeLessThan(drag(mud(1)))
    expect(drag(mud(1))).toBeGreaterThan(0.03)
    expect(drag(mud(1), packed)).toBeLessThan(0.01)
    expect(drag(mud(1), { kind: 'rock', compaction: 0 })).toBe(0)
    // The narrow tyre digs in.
    expect(wallow(3500, { width: 0.2, radius: 0.28 }, turf, mud(1)).drag).toBeGreaterThan(wallow(3500, main, turf, mud(1)).drag)
  })
  it('rolls easily in a track that is already packed', () => {
    const g = snow(0.12), mark = press(3500, main, packed, g)!
    const store = new Store(new Exposure())
    store.add(0, 0, 0, 4, { ...mark, width: main.width }, 'strip')
    expect(store.packed(0.1, 2)).toBeCloseTo(mark.depth, 6)
    expect(store.packed(0.6, 2)).toBe(0)
    expect(store.packed(0, 5)).toBe(0)
    // Snow marks are not ruts.
    expect(store.under(0.1, 2)).toMatchObject({ packed: store.packed(0.1, 2), rut: 0 })
    expect(wallow(3500, main, packed, { ...g, packed: store.packed(0, 2) }).drag).toBeLessThan(0.2 * wallow(3500, main, packed, g).drag)
  })
})

describe('the airplane in it', { timeout: 60_000 }, () => {
  it('stands lower in snow, lies still, and comes to rest sooner', () => {
    const bare = strip(firm(), 6, 10), deep = strip(snow(0.15), 6, 10)
    expect(bare.rest - deep.rest).toBeGreaterThan(0.05)
    expect(bare.rest - deep.rest).toBeLessThan(0.15)
    expect(deep.run).toBeLessThan(0.75 * bare.run)
    expect(deep.p.crash).toBe('')
    const parked = strip(snow(0.15), 8).p
    expect(parked.groundSpeed).toBe(0)
    expect(altitude(parked.x, parked.z)).toBeLessThan(parked.y)
  })
  it('sticks in deep powder with a heavy load and gets away without it', () => {
    const heavy = strip(snow(0.6), 8, 0, 1, 190), light = strip(snow(0.6), 8, 0, 1)
    expect(heavy.off).toBe(Infinity)
    expect(light.run).toBeGreaterThan(2 * heavy.run)
  })
  it('needs a longer run in snow, gives up in deep powder, and flies again off packed tracks', () => {
    const [bare, hand, deep, trodden] = [firm(), snow(0.1), snow(0.6), snow(0.1, { packed: 0.07 })].map(g => strip(g, 20, 0, 1))
    expect(hand.off).toBeGreaterThan(1.2 * bare.off)
    expect(trodden.off).toBeLessThan(hand.off)
    expect(deep.off).toBeGreaterThan(1.8 * bare.off)
  })
})

describe('on foot', () => {
  it('wades through snow, slogs through mud and walks freely on a trodden path', () => {
    const pace = (g: Going, on: Parameters<typeof trudge>[2] = turf) => trudge(84, sole, on, g).pace
    expect(pace(firm())).toBe(1)
    expect(pace(snow(0.02))).toBeGreaterThan(0.9)
    expect(pace(snow(0.3))).toBeLessThan(0.75)
    expect(pace(snow(0.3))).toBeGreaterThanOrEqual(0.5)
    expect(pace(snow(0.3, { packed: trudge(84, sole, turf, snow(0.3)).depth }))).toBeGreaterThan(0.9)
    expect(pace(mud(1))).toBeLessThan(0.95)
    expect(trudge(84, sole, turf, mud(1)).on).toBe('mud')
    expect(trudge(84, sole, turf, snow(0.1)).on).toBe('snow')
    expect(trudge(84, sole, turf, firm()).on).toBeUndefined()
  })
})

describe('the soil after the rain', () => {
  const still: Air = { rain: 0, snow: 0, temp: 8, wx: 0, wz: 0 }
  const after = (e: Exposure, hours: number, air: Partial<Air>) => { e.advance(e.minutes + hours * 60, () => ({ ...still, ...air })); return e.soak }
  it('soaks, stays muddy for hours, dries in a couple of days, and freezes hard', () => {
    const e = new Exposure()
    e.advance(10000, () => still)
    expect(e.soak).toBe(0)
    const wet = after(e, 4, { rain: 1 })
    expect(wet).toBeGreaterThan(0.9)
    expect(after(e, 8, {})).toBeGreaterThan(0.4)
    const held = e.soak
    expect(after(e, 12, { temp: -8 })).toBe(held)
    expect(e.frozen).toBe(true)
    expect(after(e, 48, {})).toBeLessThan(0.05)
    expect(e.frozen).toBe(false)
  })
  it('turns to mud when lying snow melts, and the save keeps it', () => {
    const e = new Exposure()
    e.advance(10000, () => ({ ...still, temp: -5 }))
    after(e, 6, { snow: 1, temp: -5 })
    expect(e.fresh).toBeGreaterThan(0.1)
    expect(e.soak).toBe(0)
    expect(after(e, 12, {})).toBeGreaterThan(0.3)
    const saved = new Store(e).serialize(), back = new Store(new Exposure())
    back.restore(saved)
    expect(back.exposure.soak).toBe(e.soak)
  })
})

it('warns on the load sheet that snow lengthens the take-off', () => {
  const c = { surface: 'gravel', elevationM: 100, temperatureC: 0, headwindMs: 0, engine: 1 } as const
  const roll = (going?: Going) => takeoffRoll(cub.maxGrossKg, { ...c, going }, stock)
  expect(roll(firm())).toBe(roll())
  expect(roll(snow(0.1))).toBeGreaterThan(1.15 * roll())
  expect(roll(snow(0.6))).toBeLessThan(10 * roll())
})

it('keeps the snow graded where people live, and leaves it deep in the wild', () => {
  const tracks = createTracks(undefined, () => baseline)
  tracks.update(10000, () => ({ rain: 0, snow: 1, temp: -5, wx: 0, wz: 0 }), 0, new Vector3())
  const at = (name: string) => { const s = strips.find(s => s.name === name)!; return tracks.at(s.x, s.z) }
  expect(tracks.exposure.fresh).toBeGreaterThan(0.4)
  expect(at('Spruce Creek').fresh).toBe(0.05)
  expect(at('Cape Seal').fresh).toBe(tracks.exposure.fresh)
  expect(at('Spruce Creek').soak).toBe(0)
})
