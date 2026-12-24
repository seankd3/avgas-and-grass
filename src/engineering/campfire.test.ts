import { describe, expect, it } from 'vitest'
import { burning, feed, lay, light, readCampfire, stepCampfire, tick } from './campfire'

const still = { rain: 0, windX: 0, windZ: 0 }
function run(fire: ReturnType<typeof lay>, seconds: number, air = still) {
  for (let i = 0; i < seconds / tick; i++) stepCampfire(fire, air)
  return burning(fire, Math.hypot(air.windX, air.windZ))
}
const lit = (kg: number, wet: number) => {
  const fire = lay(kg, wet)
  light(fire)
  return fire
}

describe('a campfire', { timeout: 30_000 }, () => {
  it('catches from dry wood, blazes within a few minutes and burns for over an hour', () => {
    const fire = lit(8, 0.1)
    const early = run(fire, 180)
    expect(early.flame).toBeGreaterThan(0.8)
    expect(early.heatW).toBeGreaterThan(10_000)
    expect(early.smoke).toBeLessThan(0.25)
    expect(run(fire, 3600).lit).toBe(true)
    expect(run(fire, 3 * 3600)).toMatchObject({ lit: false, heatW: 0, flame: 0, smoke: 0 })
  })
  it('only smoulders from damp wood, until it has dried itself out', () => {
    const fire = lit(8, 0.45)
    const early = run(fire, 60)
    expect(early.lit).toBe(true)
    expect(early.flame).toBeLessThan(0.15)
    expect(run(fire, 1500).flame).toBeGreaterThan(0.8)
  })
  it('will not catch from soaked wood', () => expect(run(lit(8, 0.9), 60).lit).toBe(false))
  it('is put out by rain and sulks through a drizzle', () => {
    const fire = lit(8, 0.1)
    run(fire, 600)
    expect(run(fire, 240, { ...still, rain: 0.8 }).lit).toBe(false)
    const other = lit(8, 0.1)
    run(other, 600)
    expect(run(other, 240, { ...still, rain: 0.1 }).lit).toBe(true)
  })
  it('burns hotter and faster in a wind, and spreads downwind first', () => {
    const calm = lit(8, 0.1),
      windy = lit(8, 0.1)
    const breeze = { rain: 0, windX: 8, windZ: 0 }
    run(windy, 45, breeze)
    expect(windy.heaps[5].heat).toBeGreaterThan(windy.heaps[3].heat)
    const a = run(calm, 600),
      b = run(windy, 555, breeze)
    expect(b.heatW).toBeGreaterThan(a.heatW * 1.2)
    expect(b.fuelKg).toBeLessThan(a.fuelKg)
  })
  it('throws up smoke when green boughs are heaped on', () => {
    const fire = lit(8, 0.1)
    const clean = run(fire, 600).smoke
    feed(fire, 5, 0.85)
    const signal = run(fire, 20)
    expect(signal.lit).toBe(true)
    expect(signal.smoke).toBeGreaterThan(clean * 3)
  })
  it('comes back from a save, and a broken one is dropped', () => {
    const fire = lit(8, 0.1)
    run(fire, 100)
    const back = readCampfire(JSON.parse(JSON.stringify(fire)))!
    expect(back.heaps).toEqual(fire.heaps)
    for (const bad of [undefined, null, {}, { heaps: [] }, { heaps: Array(9).fill({ kg: NaN, wet: 0, heat: 0 }) }]) expect(readCampfire(bad)).toBeUndefined()
  })
})
