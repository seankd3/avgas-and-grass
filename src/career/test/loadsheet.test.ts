import { describe, expect, it } from 'vitest'
import { cub, loadSheet, maxTakeoffKg, stationFor, stock, takeoffRoll, usefulPayload, type Stowed } from '../loadsheet'

const calm = { surface: 'gravel' as const, elevationM: 0, temperatureC: 15, headwindMs: 0, engine: 1 }
function stow(items: { id: string; kg: number; m3: number; passenger?: boolean; hazmat?: boolean }[], kit = stock) {
  const out: Stowed[] = []
  const refused: string[] = []
  for (const i of items) {
    const s = stationFor(out, i, kit)
    if (s in cub.stations) out.push({ ...i, station: s as Stowed['station'] })
    else refused.push(s)
  }
  return { out, refused }
}

describe('weight and balance', () => {
  it('leaves about 140 kg for freight with full tanks, more with less fuel or the gross kit', () => {
    expect(usefulPayload(cub.fuelL, stock)).toBeCloseTo(138, 0)
    expect(usefulPayload(cub.fuelL / 2, stock)).toBeGreaterThan(180)
    expect(usefulPayload(cub.fuelL, { ...stock, gross: true }) - usefulPayload(cub.fuelL, stock)).toBe(113)
  })
  it('seats one passenger and keeps fuel cans away from them', () => {
    const { out, refused } = stow([
      { id: 'p1', kg: 90, m3: 0, passenger: true },
      { id: 'p2', kg: 80, m3: 0, passenger: true },
      { id: 'can', kg: 16, m3: 0.03, hazmat: true },
      { id: 'duffel', kg: 22, m3: 0.12 },
    ])
    expect(out.map((i) => [i.id, i.station])).toEqual([['p1', 'rear'], ['duffel', 'baggage']])
    expect(refused).toEqual(['The rear seat is taken', 'No fuel cans with a passenger aboard'])
  })
  it('runs out of room by volume and uses the belly pod when fitted', () => {
    const crates = Array.from({ length: 6 }, (_, i) => ({ id: 'c' + i, kg: 20, m3: 0.11 }))
    expect(stow(crates).refused.length).toBeGreaterThan(0)
    expect(stow(crates, { ...stock, pod: true }).refused.length).toBeLessThan(stow(crates).refused.length)
  })
  it('flags over gross and an aft centre of gravity from a heavy baggage load', () => {
    const light = loadSheet([], cub.fuelL, stock)
    expect(light.cgOk).toBe(true)
    expect(light.overGrossKg).toBe(0)
    const heavy = loadSheet(
      [
        { id: 'a', kg: 125, m3: 0.3, station: 'rear' },
        { id: 'b', kg: 60, m3: 0.2, station: 'baggage' },
      ],
      cub.fuelL,
      stock,
    )
    expect(heavy.overGrossKg).toBeGreaterThan(40)
    expect(heavy.cg).toBeGreaterThan(cub.cgAft)
    expect(heavy.cgOk).toBe(false)
  })
  it('needs more runway when heavy, high, hot, soft or downwind', () => {
    const roll = takeoffRoll(cub.maxGrossKg, calm, stock)
    expect(roll).toBeCloseTo(67, 0) // ~61 m paved, 10% more on gravel
    expect(takeoffRoll(650, calm, stock)).toBeLessThan(roll)
    expect(takeoffRoll(cub.maxGrossKg, { ...calm, elevationM: 900, temperatureC: 25 }, stock)).toBeGreaterThan(roll * 1.3)
    expect(takeoffRoll(cub.maxGrossKg, { ...calm, surface: 'tundra' }, stock)).toBeGreaterThan(roll)
    expect(takeoffRoll(cub.maxGrossKg, { ...calm, headwindMs: 6 }, stock)).toBeLessThan(roll * 0.7)
    expect(takeoffRoll(cub.maxGrossKg, calm, { ...stock, vgs: true })).toBeLessThan(roll)
    expect(maxTakeoffKg(80, { ...calm, surface: 'tundra', elevationM: 520 }, stock)).toBeLessThan(cub.maxGrossKg)
    expect(maxTakeoffKg(500, calm, stock)).toBe(cub.maxGrossKg)
  })
})
