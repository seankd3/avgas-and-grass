import { describe, expect, it } from 'vitest'
// @ts-ignore Node typings are omitted from the browser project.
import { writeFile } from 'node:fs/promises'
import { altitude, localPoint, stakedStrip, strips } from '../land'
import { elevation, region } from '../worldsim'
import { sites } from './sites'
import { approaches, checkSite, wanted, type Finding, type Land, type Site } from './usable'

const strip = (length = 400, oneWay = false) => ({ ...stakedStrip('Test', 'gravel', 0, 0, length, 24, 10, 0), oneWay })
const dry: Land['water'] = (_x, _z, _s, y = 10) => ({ height: y, bed: y, top: y, ice: false })
const flat: Land = { surveyed: () => 10, altitude: () => 10, water: dry }
const pad = { what: 'the freight pad', x: 40, z: 0 }
const site = (more: Partial<Site> = {}): Site => ({ strip: strip(), stops: [pad], obstacles: [], ...more })
const checks = (list: Finding[]) => list.map(f => f.check)

describe('a place a pilot can use', () => {
  it('passes a long, flat, open strip beside its pad', () => {
    expect(checkSite(site(), flat)).toEqual([])
  })
  it('turns down a strip too short for a full Cub', () => {
    const [found] = checkSite(site({ strip: strip(90) }), flat)
    expect(found).toMatchObject({ check: 'length', measured: 90 })
    expect(found.limit).toBeGreaterThan(90)
  })
  it('turns down a slope the game would only hide by levelling it', () => {
    expect(checks(checkSite(site(), { ...flat, surveyed: (_, z) => 10 + z * 0.15 }))).toEqual(['ground'])
  })
  it('sees a hill off an end, and forgives it behind a strip flown one way', () => {
    // The hill stands to the north, off the 000 end.
    const hill: Land = { ...flat, altitude: (_, z) => z < -600 ? 90 : 10 }
    const found = checkSite(site(), hill)
    expect(checks(found)).toEqual(['approach'])
    expect(found[0].z).toBeLessThan(-600)
    expect(checkSite(site({ strip: strip(400, true) }), hill)).toEqual([])
    expect(checks(checkSite(site({ strip: strip(400, true) }), { ...flat, altitude: (_, z) => z > 600 ? 90 : 10 }))).toEqual(['approach'])
  })
  it('lets a pilot turn away from a mountain, but not out of a pit', () => {
    const mountain: Land = { ...flat, altitude: (x, z) => z < -2200 && x > -300 ? 600 : 10 }
    expect(checkSite(site(), mountain)).toEqual([])
    const pit: Land = { ...flat, altitude: (x, z) => z < -2200 || (z < -600 && Math.abs(x) > 500) ? 600 : 10 }
    expect(checks(checkSite(site(), pit))).toEqual(['approach'])
  })
  it('finds a pad cut off by a creek, a bank or a wall, and a way round when there is one', () => {
    const ditch = (stop: number): Land => ({ ...flat, water: (x, z, _, y = 10) => ({ height: y, bed: Math.abs(x - 28) < 2 && z < stop ? y - 1 : y, top: y, ice: false }) })
    expect(checks(checkSite(site(), ditch(Infinity)))).toEqual(['walk'])
    expect(checkSite(site(), ditch(10))).toEqual([])
    expect(checks(checkSite(site(), { ...flat, altitude: (x, z) => x > 28 && x < 200 && Math.abs(z) < 230 ? 14 : 10 }))).toEqual(['walk'])
    const wall = { x: 28, z: 0, y: 10, w: 1, d: 400, h: 3 }
    expect(checks(checkSite(site({ obstacles: [wall] }), flat))).toEqual(['walk'])
    expect(checkSite(site({ obstacles: [{ ...wall, h: 0.3 }] }), flat)).toEqual([])
    expect(checkSite(site({ obstacles: [{ ...wall, d: 20 }] }), flat)).toEqual([])
  })
})

// The land still moves, so what is wrong with it is written down rather than failed:
// PLACE_REPORT=docs/place-check.json npx vitest run src/names/usable.test.ts
it('checks every field on the survey', async () => {
  const all = sites(), found = all.flatMap(s => checkSite(s, { altitude, surveyed: (x, z) => elevation(region!, x, z) }))
  expect(all.map(s => s.strip.name)).toEqual(strips.map(s => s.name))
  for (const { strip: s, stops } of all) for (const stop of stops) {
    const p = localPoint(s, 0, 0)
    expect(Math.hypot(stop.x - p.x, stop.z - p.z), `${s.name}, ${stop.what}`).toBeLessThan(500)
  }
  for (const f of found) expect(all.some(s => s.strip.name === f.place)).toBe(true)
  // @ts-ignore Node typings are omitted from the browser project.
  const path = process.env.PLACE_REPORT
  if (path) await writeFile(path, JSON.stringify({
    checked: all.map(({ strip: s, stops }) => ({
      place: s.name, length: s.length, wanted: Math.ceil(wanted(s)), stops: stops.length,
      approaches: approaches(s, altitude).map(a => ({ end: a.end, climb: Math.round(a.climb * 1000) / 1000, turning: Math.round(a.out * 1000) / 1000 })),
    })),
    found,
  }, null, 1) + '\n')
}, 120000)
