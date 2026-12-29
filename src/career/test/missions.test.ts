import { describe, expect, it } from 'vitest'
import { generateBoard, returnLeg, tripCapacity, type Context } from '../missions'
import { stationFor, stock, cub } from '../loadsheet'
import { placesFrom } from '../places'
import { places } from './fixtures'
import { strips as worldStrips } from '../../land'

const ctx: Context = { seed: 1997, serial: 100, standing: 50, reputation: () => 50, kit: stock, weather: 1 }

describe('daily board', () => {
  it('is the same for the same seed and day, and different on other days and seeds', () => {
    const a = generateBoard(places, 3, ctx)
    expect(generateBoard(places, 3, ctx)).toEqual(a)
    expect(generateBoard(places, 4, ctx)).not.toEqual(a)
    expect(generateBoard(places, 3, { ...ctx, seed: 2 })).not.toEqual(a)
    expect(a.length).toBeGreaterThanOrEqual(4)
    expect(a.length).toBeLessThanOrEqual(7)
  })
  it('only sends jobs to usable places, never from a place to itself', () => {
    for (let d = 1; d < 40; d++)
      for (const j of generateBoard(places, d, ctx)) {
        expect(j.from).not.toBe(j.to)
        expect([j.from, j.to]).not.toContain('moose-lake')
        expect(j.pay).toBeGreaterThan(0)
        expect(j.deadline).toBeGreaterThan(j.posted)
      }
  })
  it('makes every load something a Super Cub can carry, in enough trips', () => {
    for (let d = 1; d < 60; d++)
      for (const j of generateBoard(places, d, ctx)) {
        for (const c of j.cargo) expect(stationFor([], c, stock) in cub.stations).toBe(true)
        const from = places.find((p) => p.id === j.from)!
        const kg = j.cargo.reduce((s, c) => s + c.kg, 0)
        expect(j.trips * tripCapacity(from, stock)).toBeGreaterThanOrEqual(kg)
        expect(j.cargo.some(c => c.passenger)).toBe(false)
      }
  })
  it('limits loads out of a short, high tundra strip', () => {
    const ridge = places.find((p) => p.id === 'hungry-ridge')!
    const base = places.find((p) => p.home)!
    expect(tripCapacity(ridge, stock)).toBeLessThan(tripCapacity(base, stock))
  })
  it('holds medical work back until the health service trusts you', () => {
    const low = { ...ctx, reputation: (c: string) => (c === 'health' ? 10 : 50) }
    for (let d = 1; d < 40; d++) expect(generateBoard(places, d, low).some((j) => j.customer === 'health')).toBe(false)
  })
  it('offers work across the surveyed strips within the first month', () => {
    const surveyed = placesFrom(worldStrips)
    const jobs = Array.from({ length: 30 }, (_, d) => generateBoard(surveyed, d + 1, ctx)).flat()
    expect(jobs.length).toBeGreaterThan(90)
    expect(new Set(jobs.flatMap(j => [j.from, j.to]))).toEqual(new Set(surveyed.map(p => p.id)))
  })
  it('books gear collection days later with the same equipment', () => {
    const hunter = Array.from({ length: 60 }, (_, d) => generateBoard(places, d + 1, ctx)).flat().find((j) => j.kind === 'hunter')!
    expect(hunter).toBeDefined()
    const back = returnLeg(hunter, hunter.posted + 600, 999, ctx, places)
    expect(back.from).toBe(hunter.to)
    expect(back.to).toBe(hunter.from)
    expect(back.available!).toBeGreaterThan(hunter.posted + 1440)
    expect(back.cargo.map(c => c.label)).toEqual(expect.arrayContaining(hunter.cargo.map(c => c.label)))
    expect(back.cargo.some(c => c.passenger)).toBe(false)
  })
})
