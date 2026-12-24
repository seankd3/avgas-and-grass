import { expect, it } from 'vitest'
import survey from '../../survey.json'
import { strips } from '../../land'
import { stock } from '../loadsheet'
import { generateBoard } from '../missions'
import { knownType, placesFrom, type PlaceType } from '../places'

const ctx = { seed: 7, serial: 1, standing: 60, reputation: () => 60, kit: stock, weather: 1 }
const places = placesFrom(strips)
const board = Array.from({ length: 600 }, (_, d) => generateBoard(places, d + 1, { ...ctx, seed: d })).flat()
const kind = (id: string) => places.find((p) => p.id === id)!.type
const goesTo = (job: string) => new Set(board.filter((j) => j.kind === job).map((j) => kind(j.kind === 'meat' ? j.from : j.to)))

it('knows every kind of place the world writes', () => {
  for (const s of survey.strips) expect(knownType(s.type), s.type).toBeDefined()
  for (const kind of ['port', 'river town', 'mine', 'gold camp', 'lodge', 'Arctic village', 'homestead']) expect(knownType(kind), kind).toBeDefined()
})

it('believes the stated type over the name', () => {
  const at = { x: 0, z: 0, y: 0, length: 400, width: 30 }
  const [, port, landing, odd, named] = placesFrom([
    { ...at, name: 'Home' }, { ...at, name: 'Kelp Harbor', type: 'port' }, { ...at, name: 'Murre Landing', type: 'mine' },
    { ...at, name: 'Village Creek', type: 'something new' }, { ...at, name: 'Nikolai Village' },
  ])
  expect(port).toMatchObject({ type: 'town', clinic: true, post: true })
  expect(port.fuelPrice).not.toBeNull()
  expect(landing.type).toBe('mine')
  expect(odd.type).toBe('strip')
  expect(named.type).toBe('village')
})

it('sends work only where it makes sense', () => {
  expect(goesTo('mine')).toEqual(new Set<PlaceType>(['mine']))
  for (const job of ['hunter', 'angler', 'haul', 'freight', 'mail', 'meat']) {
    expect(goesTo(job).size, job).toBeGreaterThan(0)
    expect(goesTo(job).has('glacier'), job).toBe(false)
    expect(goesTo(job).has('mountain'), job).toBe(false)
  }
  // Nowhere is left off the board.
  expect(new Set(board.flatMap((j) => [j.from, j.to]))).toEqual(new Set(places.map((p) => p.id)))
})

it('has no mine work in a world without a mine', () => {
  const none = placesFrom(strips.filter((s) => s.type !== 'mine'))
  expect(Array.from({ length: 200 }, (_, d) => generateBoard(none, d + 1, ctx)).flat().some((j) => j.kind === 'mine')).toBe(false)
})

it('writes notes that fit whoever the passenger is', () => {
  for (const j of board) for (const n of j.notes) expect(n).not.toMatch(/\b(he|she|him|her|his|hers)\b/i)
})
