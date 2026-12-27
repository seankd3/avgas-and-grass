import { expect, it } from 'vitest'
import { Exposure, type Air } from '../src/fx/tracks/exposure'
import { patch } from '../src/env/patch'
import { Store } from '../src/fx/tracks/store'
import { laying, layingLib, lieAt, pitch, type Lie } from '../src/sim/lie'
import { carried, firm, snowGrip, trudge, wallow, type Going } from '../src/sim/soft'

const tyre = { width: 0.33, radius: 0.37 }, ski = { width: 0.3, length: 1.8 }, sole = { length: 0.3, width: 0.11 }
const turf = { kind: 'tundra', compaction: 0, moisture: 0 } as const, strip = { kind: 'gravel', compaction: 0.92, moisture: 0 } as const
const flat: Lie = [0, 0, 0], hollow: Lie = [0, 0, 0.7], crest: Lie = [0, 0, -0.7]
const air: Air = { rain: 0, snow: 0, temp: -8, wx: 0, wz: 0 }
const storm = () => { const e = new Exposure(); e.advance(10000, () => ({ ...air, snow: 1 })); return e }
const after = (e: Exposure, hours: number, more: Partial<Air>) => (e.advance(e.minutes + hours * 60, () => ({ ...air, ...more })), e)

it('eases the lie of the land between its points and gives the points themselves exactly', () => {
  const a = lieAt(96, -320), b = lieAt(96 + pitch, -320), mid = lieAt(96 + pitch / 2, -320)
  for (let k = 0; k < 3; k++) expect(mid[k]).toBeCloseTo((a[k] + b[k]) / 2, 9)
  let least = 9, most = -9
  for (let n = 0; n < 400; n++) { const h = lieAt(37 * n - 7000, 53 * n - 9000)[2]; least = Math.min(least, h); most = Math.max(most, h) }
  expect(least).toBeLessThan(-0.3)
  expect(most).toBeGreaterThan(0.3)
})

it('keeps every point straight when far places share its room', () => {
  const spots = [96, 96 + 1024, 96 - 2048], first = spots.map(x => lieAt(x, -320).slice())
  expect(first[0]).not.toEqual(first[1])
  for (let n = 0; n < 3; n++) spots.forEach((x, k) => expect(lieAt(x, -320)).toEqual(first[k]))
})

it('gives tiles of every size the lie that the wheels feel', () => {
  for (const size of [256, 128, 32]) {
    const { position, lie } = patch(1024, -2048, size).attributes
    let land = 0
    for (let k = 0; k < 17 * 17; k += 7) {
      if (position.getY(k) <= 0) continue
      const want = lieAt(1024 + k % 17 * size / 16, -2048 + Math.floor(k / 17) * size / 16)
      want.forEach((v, c) => expect(4 * lie.getComponent(k, c)).toBeCloseTo(v, 3))
      land++
    }
    expect(land, String(size)).toBeGreaterThan(20)
  }
})

it('drifts snow into hollows and lee slopes, strips crests, and leaves the woods alone', () => {
  const share = (lie: Lie, trees = 0) => laying(lie, 0.8, 0, trees, 0).share
  expect(laying(crest, 0, 0, 0, 0).share).toBe(1)
  expect(share(hollow)).toBeGreaterThan(1.6)
  expect(share(crest)).toBeLessThan(0.4)
  expect(share([0.2, 0, 0])).toBeLessThan(0.7) // it climbs into the wind
  expect(share([-0.2, 0, 0])).toBeGreaterThan(1.3)
  expect(Math.abs(share(crest, 1) - 1)).toBeLessThan(0.2 * Math.abs(share(crest) - 1))
})

it('dries the high ground first and leaves a bog in the low', () => {
  const soak = (lie: Lie, s: number) => laying(lie, 0, 0, 0, s).soak
  expect(soak(hollow, 0.3)).toBeGreaterThan(0.5)
  expect(soak(crest, 0.3)).toBeLessThan(0.2)
  expect(soak(hollow, 0)).toBe(0)
  const mud = (low: number): Going => ({ ...firm(), soak: 1, low })
  expect(wallow(3500, tyre, turf, mud(1)).drag).toBeGreaterThan(1.8 * wallow(3500, tyre, turf, mud(0)).drag)
  // A made strip holds up wherever it lies.
  expect(wallow(3500, tyre, strip, mud(1)).drag / 3500).toBeLessThan(0.02)
})

it('draws the snow and the mud by the same sums that the wheels feel', () => {
  const body = layingLib.match(/\{([\s\S]*)\}/)![1].replace(/\bfloat /g, 'let ').replace(/return vec3\((.*)\);/, 'return [$1];')
    .replace(/length\(blow\)/, 'hypot(blow.x,blow.y)').replace(/length\(lie\.xy\)/, 'hypot(lie.x,lie.y)').replace(/dot\(lie\.xy,blow\)/, '(lie.x*blow.x+lie.y*blow.y)')
  const drawn = new Function('lie', 'blow', 'shelter', 'soak', `const {pow,min,hypot}=Math,clamp=(v,a,b)=>Math.min(b,Math.max(a,v));${body}`)
  for (const lie of [flat, hollow, crest, [0.1, -0.3, 0.2], [-0.4, 0.1, -0.1]] as Lie[])
    for (const [bx, bz, trees, soak] of [[0, 0, 0, 0], [0.6, -0.5, 0, 0.4], [-0.9, 0.1, 0.7, 1]]) {
      const want = laying(lie, bx, bz, trees, soak), got = drawn({ x: lie[0], y: lie[1], z: lie[2] }, { x: bx, y: bz }, trees, soak)
      ;[want.share, want.low, want.soak].forEach((v, k) => expect(got[k]).toBeCloseTo(v, 9))
    }
})

it('ages the snow: wind sorts and crusts it, a thaw wets it, frost sets it, and new snow starts over', () => {
  const calm = after(storm(), 24, {})
  expect(Math.hypot(calm.blowX, calm.blowZ)).toBe(0)
  const windy = after(storm(), 24, { wx: 12 })
  expect(windy.blowX).toBeGreaterThan(0.6)
  expect(windy.blowX).toBeLessThanOrEqual(1)
  expect(windy.crust).toBeGreaterThan(0.3)
  const thawed = after(storm(), 5, { temp: 3 })
  expect(thawed.damp).toBeGreaterThan(0.8)
  expect(after(thawed, 12, {}).crust).toBeGreaterThan(0.75)
  expect(thawed.glaze).toBeGreaterThan(0.4)
  expect(thawed.damp).toBeLessThan(0.05)
  expect(after(thawed, 6, { snow: 1 }).crust).toBeLessThan(0.05)
  // It is all kept by a save, and gone with the snow.
  const saved = new Store(windy).serialize(), back = new Store(new Exposure())
  back.restore(saved)
  expect(back.exposure.blowX).toBe(windy.blowX)
  expect(back.exposure.crust).toBe(windy.crust)
  after(windy, 24 * 14, { temp: 8 })
  expect([windy.fresh, windy.blowX, windy.crust, windy.damp]).toEqual([0, 0, 0, 0])
})

it('carries a man and an airplane on skis on a hard crust, and lets wheels through', () => {
  const hard: Going = { ...firm(), fresh: 0.3, crust: 0.95 }, loose: Going = { ...hard, crust: 0 }
  expect(carried(3500, ski, hard)).toBe(true)
  expect(carried(3500, tyre, hard)).toBe(false)
  expect(trudge(84, sole, turf, hard).pace).toBeGreaterThan(0.95)
  expect(trudge(84, sole, turf, loose).pace).toBeLessThan(0.75)
  expect(wallow(3500, tyre, turf, hard).drag).toBeGreaterThan(wallow(3500, tyre, turf, loose).drag)
  expect(wallow(3500, ski, turf, loose).depth).toBeLessThan(0.5 * wallow(3500, tyre, turf, loose).depth)
})

it('greases bare soil with the first rain, holds on a made strip, and is worst on glazed snow', () => {
  const wet = { ...firm(), soak: 0.3 }
  expect(snowGrip(firm(), 0)).toBe(1)
  expect(snowGrip(wet, 0)).toBeLessThan(0.7)
  expect(snowGrip(wet, 1)).toBeGreaterThan(0.9)
  expect(snowGrip({ ...firm(), fresh: 0.1, glaze: 1 })).toBeLessThan(0.5 * snowGrip({ ...firm(), fresh: 0.02 }))
})

it('drops a wheel into an old rut, frozen hard or not', () => {
  expect(wallow(3500, tyre, turf, { ...firm(), rut: 0.09 })).toEqual({ depth: 0.09, drag: 0 })
})
