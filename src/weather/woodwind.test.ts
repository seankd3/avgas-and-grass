import { expect, it } from 'vitest'
import { localPoint, setCloseRelief, strips } from '../land'
import { Atmosphere } from './atmosphere'
import { sampleFront } from './fronts'
import { airFloor, flowSample, ridgeFlow } from './ridge'
import { localFlow } from './woodwind'

// A stand on the west side, open grass on the centreline and a break
// towards the lake on the east. Compare against exactly the same terrain.
const field = strips.find(s => s.name === 'Loon Lake')!
const wx = field.cos * 12, wz = field.sin * 12
function across(m: number, h: number, side = 1) {
  const { x, z } = localPoint(field, m, 151)
  const ground = airFloor(x, z)
  const args = [x, ground + h, z, ground, wx * side, wz * side] as const
  const open = ridgeFlow(...args), wind = localFlow(...args)
  return { x, z, ground, wind, open, lift: wind.y - open.y }
}

it('carries shelter out onto the grass and reverses the flow over the trees', () => {
  const inside = across(-120, 4), edge = across(-60, 4), centre = across(0, 4)
  expect(inside.wind.through).toBeLessThan(.6)
  expect(edge.wind.through).toBeGreaterThan(inside.wind.through)
  expect(centre.wind.through).toBeGreaterThan(edge.wind.through)
  expect(centre.wind.through).toBeLessThan(.96)
  expect(across(0, 4, -1).wind.through).toBeGreaterThan(centre.wind.through)
  const out = across(-60, 20), into = across(-60, 20, -1)
  expect(out.lift).toBeLessThan(-.6)
  expect(out.lift).toBeCloseTo(-into.lift, 8)
  expect(out.wind.lee).toBeGreaterThan(out.open.lee + .25)
  const high = across(-60, 75)
  expect(high.wind).toEqual(high.open)
  const { x, z, ground, wind } = centre
  const air = new Atmosphere()
  air.set({ wx, wz, cover: 0, convection: 0, gust: 0 }, 0)
  const mast = sampleFront(1997, 0, x, z, ground, undefined, air.conditions)
  const inFlight = air.windAt(x, ground + 4, z)
  expect([wind.x, wind.z]).toEqual([mast.windX, mast.windZ])
  expect([inFlight.x, inFlight.z]).toEqual([mast.windX, mast.windZ])
  expect(Math.abs(air.windAt(x, ground, z).y)).toBe(0)
})

it('keeps horizontal flow and shelter identical when plants skip the lift calculation', () => {
  const scratch = flowSample()
  for (const m of [-120, -60, 0, 70]) for (const h of [4, 20, 75]) {
    const { x, z, ground } = across(m, h)
    for (const [u, v] of [[wx, wz], [-wx, -wz], [0, 1], [.25, 0], [0, 0]]) {
      const args = [x, ground + h, z, ground, u, v] as const
      scratch.y = 1
      expect(localFlow(...args, scratch, false)).toEqual({ ...localFlow(...args), y: 0 })
    }
  }
})

it('keeps a crossing continuous through grid seams, camera relief and cache eviction', () => {
  let prior = across(-120, 22).wind
  let peak = 0
  for (let i = -1199; i <= 0; i++) {
    const w = across(i / 10, 22).wind
    peak = Math.max(peak, Math.hypot(w.x - prior.x, w.y - prior.y, w.z - prior.z))
    prior = w
  }
  expect(peak).toBeLessThan(.05)
  const { x, z, ground, wind } = across(-60, 20)
  const scratch = flowSample()
  try {
    setCloseRelief(() => .3)
    // Same cache slots on the other side of the valley.
    localFlow(x - 2560, 10, z + 2560, 0, wx, wz, scratch)
    expect(localFlow(x, ground + 20, z, ground, wx, wz, scratch)).toEqual(wind)
    expect(localFlow(x, ground + 20, z, ground, 0, 0, scratch)).toEqual(flowSample())
    expect(localFlow(x, ground + 100, z, ground, wx, wz, scratch)).toEqual(ridgeFlow(x, ground + 100, z, ground, wx, wz))
  } finally { setCloseRelief() }
})
