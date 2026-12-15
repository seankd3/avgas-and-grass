import { places } from './fixtures'
import { departure, moveStowed, stowAt } from '../loadsheet'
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

it('restows only where the load fits and frees the rear seat for a passenger', () => {
  const crate = { id: 'parts', kg: 40, m3: 0.15 }
  const seat = { ...crate, station: 'rear' as const }
  const pax = { id: 'pax', passenger: true, kg: 80, m3: 0 }
  const kit = { ...stock, pod: true }
  const bags = moveStowed([seat], crate.id, 'baggage', kit)
  if (typeof bags === 'string') throw Error(bags)
  expect(loadSheet([bags], 80, kit).cg).toBeGreaterThan(loadSheet([seat], 80, kit).cg)
  expect(stowAt([bags], pax, 'rear', kit)).toMatchObject({ station: 'rear' })
  expect(moveStowed([bags], crate.id, 'pod', stock)).toBeTypeOf('string')
  expect(moveStowed([bags], crate.id, 'pod', kit)).toMatchObject({ station: 'pod' })
  expect(stowAt([], pax, 'baggage', kit)).toBeTypeOf('string')
  expect(stowAt([{ ...pax, station: 'rear' }], { ...crate, hazmat: true }, 'pod', kit)).toBeTypeOf('string')
  expect(stowAt([], { ...crate, m3: 0.25 }, 'pod', kit)).toBeTypeOf('string')
  expect(stowAt([], { ...crate, kg: 65 }, 'baggage', kit)).toBeTypeOf('string')
})

it('projects the wind onto the selected runway end and includes wetness and power', () => {
  const strip = { ...places[3], heading: Math.PI / 2 }
  const air = { wx: -5, wz: 8, temperatureC: 20, wetness: 0, engine: 1 }
  const run = departure(strip, strip.heading, 750, stock, air)
  expect(run.length).toBe(strip.length)
  expect(run.roll).toBe(Math.ceil(takeoffRoll(750, { ...air, headwindMs: 5, elevationM: strip.y, surface: strip.surface }, stock)))
  expect(departure(strip, -strip.heading, 750, stock, air).roll).toBeGreaterThan(run.roll)
  for (const change of [{ wetness: 1 }, { engine: 0.4 }])
    expect(departure(strip, strip.heading, 750, stock, { ...air, ...change }).roll).toBeGreaterThan(run.roll)
})
