import { expect, it } from 'vitest'
import { Vector3 } from 'three'
import { createTracks } from '../../fx/tracks'
import type { Air } from '../../fx/tracks/exposure'
import { strips } from '../../land'
import { tires } from '../../sim/gear'
import { firm, wallow, type Going } from '../../sim/soft'
import { baseline } from '../../wilderness/seasons'
import { advice, describe, drags, phrase, stuck, survey, words, type Spot, type State } from '../ground'
import { cub, loadSheet, stock } from '../loadsheet'
import { Career, freshState } from '../model'
import { loadRows } from '../paper'
import { placesFrom } from '../places'
import { flat } from './fixtures'

const places = placesFrom(strips), named = (name: string) => places.find((p) => p.name === name)!
const grass = { kind: 'grass', compaction: 0.92 } as const
// A strip running north and south, so its first looks are at the north end.
const lay = (going: (along: number) => Partial<Going>): Spot[] =>
  [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((along) => ({ along, on: grass, going: { ...firm(), ...going(along) } }))
const told = (going: (along: number) => Partial<Going>, kg?: number) => describe({ heading: 0 }, lay(going), kg)

it('says what holds the wheels, and which end it is on', () => {
  const said = (going: (along: number) => Partial<Going>) => phrase(told(going))
  expect(said(() => ({}))).toBe('Firm')
  expect(said(() => ({ fresh: 0.03 }))).toBe('Thin snow')
  expect(said(() => ({ fresh: 0.3 }))).toBe('Deep loose snow')
  expect(said(() => ({ old: 0.3 }))).toBe('Old soft snow')
  expect(said(() => ({ fresh: 0.15, crust: 0.9 }))).toBe('Breakable crust')
  expect(said(() => ({ fresh: 0.1, damp: 0.9 }))).toBe('Wet heavy snow')
  expect(said((a) => ({ fresh: a < 0 ? 0.3 : 0.02 }))).toBe('Drifted deep on the north end')
  expect(said((a) => ({ fresh: a > 0.8 ? 0.02 : 0 }))).toBe('Blown bare and hard')
  expect(said(() => ({ fresh: 0.04, crust: 1, glaze: 0.6 }))).toBe('Glazed over')
  expect(said((a) => (a > 0.4 ? { soak: 1, low: 0.9 } : { soak: 0.1 }))).toBe('Boggy on the south end')
  expect(said(() => ({ soak: 0.45, low: 0.8 }))).toBe('Wet and sticky')
  expect(said(() => ({ soak: 1, low: 0.6 }))).toBe('Soaked and soft')
  expect(said((a) => ({ rut: a === 0 ? 0.05 : 0 }))).toBe('Ruts set hard')
})

it('names the ends by the way the strip really lies', () => {
  const west = describe({ heading: Math.PI / 2 }, lay((a) => ({ fresh: a > 0 ? 0.3 : 0 })))
  expect(west.end).toBe('west') // localPoint runs along (-sin, cos)
})

it('warns hardest exactly where a loaded wheel is held, and less for a light one', () => {
  const load = (cub.maxGrossKg * 9.81) / 2
  for (const fresh of [0.05, 0.1, 0.15, 0.2, 0.3]) {
    const g = told(() => ({ fresh }))
    expect(g.held).toBe(wallow(load, tires.Tundra, grass, { ...firm(), fresh }).drag / load)
    expect(advice(g)).toBe(g.held >= stuck ? 'Skis, or go in light.' : g.held >= drags ? 'Keep some power on and keep it rolling.' : undefined)
  }
  expect(told(() => ({ fresh: 0.3 })).held).toBeGreaterThan(stuck)
  expect(told(() => ({ fresh: 0.05 })).held).toBeLessThan(drags)
  expect(told(() => ({ fresh: 0.3 }), 608).held).toBeLessThan(told(() => ({ fresh: 0.3 })).held)
})

it('reads the real strips after a storm, a thaw and a freeze, and rain', () => {
  const still: Air = { rain: 0, snow: 0, temp: -8, wx: 0, wz: 0 }
  const after = (...spells: [hours: number, air: Partial<Air>][]) => {
    const tracks = createTracks(undefined, () => baseline)
    tracks.exposure.advance(10000, () => still)
    for (const [hours, air] of spells) tracks.exposure.advance(tracks.exposure.minutes + hours * 60, () => ({ ...still, ...air }))
    return (name: string) => describe(named(name), survey(named(name), (x, z, reach) => tracks.at(x, z, true, reach)))
  }
  const calm = after()
  expect(calm('Spruce Creek').state).toBe('firm')
  const storm = after([8, { snow: 1 }])
  expect(storm('Split Tail')).toMatchObject({ state: 'deep' })
  expect(storm('Split Tail').held).toBeGreaterThan(stuck)
  expect(storm('Spruce Creek').state).toBe('dusted') // graded where people live
  expect(after([8, { snow: 1 }], [24, { wx: 14 }])('Split Tail').state).toBe('drifted')
  expect(after([8, { snow: 1 }], [6, { temp: 3 }])('Split Tail').state).toBe('wet')
  expect(after([8, { snow: 1 }], [6, { temp: 3 }], [12, {}])('Split Tail').state).toBe('crust')
  expect(after([6, { rain: 1, temp: 8 }])('Loon Lake').state).toBe('soaked')
  // The high ground dries first, so it ends up firm but for the low spots.
  const drying = [6, 12, 18, 24, 48, 72].map((hours) => after([6, { rain: 1, temp: 8 }], [hours, { temp: 8 }])('Loon Lake').state)
  expect(drying.some((s) => s === 'sticky' || s === 'boggy'), drying.join()).toBe(true)
  expect(drying.at(-1)).toBe('firm')
  for (const p of places) expect(Number.isFinite(describe(p, survey(p, () => ({ ...firm(), soak: 1, low: 1 }))).held), p.name).toBe(true)
})

it('finds ruts beside the middle of the strip once they have frozen', () => {
  const tracks = createTracks(undefined, () => baseline), p = named('Loon Lake')
  tracks.update(10000, () => ({ rain: 0, snow: 0, temp: -5, wx: 0, wz: 0 }), 0, new Vector3())
  const side = { x: p.x + 1.1 * Math.cos(p.heading), z: p.z + 1.1 * Math.sin(p.heading) }
  tracks.store.add(side.x, side.z, Math.PI - p.heading, 4, { width: 0.28, depth: 0.06, ground: 'grass' }, 'strip')
  tracks.store.add(side.x, side.z, -p.heading, 4, { width: 0.28, depth: 0.06, ground: 'grass' }, 'strip')
  expect(tracks.at(p.x, p.z).rut).toBe(0)
  expect(describe(p, survey(p, (x, z, reach) => tracks.at(x, z, true, reach))).state).toBe('ruts')
})

it('adds surface advice to the text report only when the strip calls for care', () => {
  const c = new Career(places, freshState(1997), { altitude: flat }), bar = named('Otter Bar')
  const report = (going: Partial<Going>) =>
    c.flightService(bar, 'report', { x: 0, z: 0, ground: true } as never, told(() => going))
  const fair = report({})
  expect(fair).toContain('Otter Bar, ')
  expect(report({ fresh: 0.3 })).toBe(fair + ' Deep loose snow. Skis, or go in light.')
})

it('adds one line to the load sheet when the ground matters, red when this load would stay put', () => {
  const live = { grossKg: 790, arm: 15, forward: 7, aft: 20, baggageKg: 0 }, sheet = loadSheet([], 70, stock)
  const row = (going: Partial<Going>) => loadRows(sheet, 70, { ...live, ground: told(() => going) }).slice(5)
  expect(row({})).toEqual([])
  expect(row({ fresh: 0.03 })).toEqual([])
  expect(row({ fresh: 0.12 })).toEqual([['Ground  deep loose snow', false]])
  expect(row({ fresh: 0.3 })).toEqual([['Ground  deep loose snow', true]])
})

it('never lectures', () => {
  for (const state of Object.keys(words) as State[]) for (const held of [0, drags, stuck])
    for (const text of [words[state], advice({ state, held }) ?? '']) {
      expect(text.length).toBeLessThan(45)
      expect(text).not.toMatch(/[—–]/)
    }
})
