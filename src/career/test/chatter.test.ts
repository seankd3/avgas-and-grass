import { describe, expect, it } from 'vitest'
import { strips } from '../../land'
import { presets } from '../../weather/atmosphere'
import { sampleFront, type Observation, type Observe } from '../../weather/fronts'
import { chatter, skyAt, type Chatter } from '../chatter'
import { at, daylight } from '../clock'
import type { Work } from '../economy'
import { placesFrom, type Place } from '../places'
import { rng } from '../rng'

const places = placesFrom(strips)
const named = (name: string) => places.find((p) => p.name === name)!
const pass = named('Needle Pass'), lake = named('Loon Lake')
const noon = at(3, 13)
// Fair, calm, mild weather everywhere except what a test changes at a strip.
const fair: Observation = { ...sampleFront(1997, noon, 0, 0, 0, undefined, presets.clear), windX: 0, windZ: 0, gusts: 0, temperatureC: 10, trend: 'steady' }
const weather = (at: Partial<Record<string, Partial<Observation>>> = {}, all: Partial<Observation> = {}): Observe =>
  (p) => ({ ...fair, ...all, ...at[(p as Place).name] })

// Many independent calls under the same weather, as the game makes them a minute apart.
function calls(observe: Observe, minutes = noon, squawk: boolean | readonly Work[] = false, n = 600) {
  return Array.from({ length: n }, (_, i) => chatter(rng(i * 7919 + 11), places, minutes, observe, [], squawk))
}
const topic = (list: Chatter[], t: string) => list.filter((c) => c.key.startsWith(t + ':'))
const texts = (list: Chatter[]) => list.map((c) => c.text)

describe('weather on the radio', () => {
  it('reports rotor and the real wind in the pass, and nothing of it on a calm day', () => {
    // 12 m/s from the west with 6 m/s of gust spread: twenty-three knots, gusting thirty-five.
    const wind = calls(weather({ 'Needle Pass': { windX: 12, windZ: 0, gusts: 6 } }))
    const said = texts(topic(wind, 'wind'))
    expect(said.length).toBeGreaterThan(20)
    expect(said.every((t) => t.includes('Needle Pass'))).toBe(true)
    expect(said).toContain('Pilot report, Needle Pass. Moderate to severe turbulence through the pass. Wind west at twenty-three, gusting thirty-five.')
    expect(said.some((t) => /through the pass (east|west)bound\. Wind out of the west about twenty-three\. Rough on the lee side/.test(t))).toBe(true)
    expect(said.some((t) => t.includes("ugly in the notch. Wind's west, gusting thirty-five."))).toBe(true)
    expect(topic(calls(weather()), 'wind')).toEqual([])
  })

  it('calls a crosswind across a strip in knots from the side it blows from', () => {
    // 8 m/s square across the strip, whichever way the land laid it, is about sixteen knots.
    const windX = -8 * Math.cos(lake.heading), windZ = -8 * Math.sin(lake.heading)
    const said = texts(topic(calls(weather({ 'Loon Lake': { windX, windZ, gusts: 0 } })), 'wind'))
    const { from } = skyAt(lake, { ...fair, windX, windZ })
    expect(said.some((t) => t.startsWith('Loon Lake traffic, ') && t.includes(`on the ground at Loon Lake. Wind's straight across out of the ${from}, about sixteen.`))).toBe(true)
  })

  it('turns pilots back from fog on the lake and recommends against VFR', () => {
    const fog = calls(weather({ 'Loon Lake': { visibilityM: 800, ceilingM: 60, rain: 0, snow: 0 } }))
    const said = texts(topic(fog, 'low'))
    expect(said.length).toBeGreaterThan(20)
    expect(said).toContain('Pilot report, Loon Lake. Ceiling two hundred, visibility half a mile in fog. VFR flight not recommended.')
    expect(said.some((t) => /I'm turning back\. Scud's right down on the water at Loon Lake\. Maybe half a mile\./.test(t))).toBe(true)
    expect(said).toContain("There's a fog bank sitting on Loon Lake. I can see the tops of the spruce and that's about it.")
    expect(topic(calls(weather()), 'low')).toEqual([])
  })

  it('talks carb heat and soft wet snow when it is wet near freezing', () => {
    const slush = calls(weather({ 'Spruce Creek': { snow: 0.7, rain: 0, temperatureC: 0 }, 'Otter Bar': { snow: 0.7, rain: 0, temperatureC: -1 } }))
    const ice = texts(topic(slush, 'ice'))
    expect(ice).toContain('Kid, Hank. Wet and right around freezing. Pull the carb heat before you need it, not after.')
    expect(ice.some((t) => /landed Otter Bar\. Wet snow on the strip\. It's soft, keep the tail light\./.test(t))).toBe(true)
    const carb = texts(topic(calls(weather({ Tamarack: { rain: 0.6, temperatureC: 6 } })), 'ice'))
    expect(carb).toContain("Picked up some carb ice coming past Tamarack. Carb heat cleared it. It's that kind of day.")
    expect(topic(calls(weather()), 'ice')).toEqual([])
  })

  it('counts down the light at dusk and sees the northern lights on a clear night', () => {
    const day = 3, { sunset } = daylight(at(day, 0))
    const dusk = texts(topic(calls(weather(), at(day, sunset - 0.25)), 'dusk'))
    expect(dusk).toContain("Two Alpha Kilo, base. Sun's down in about fifteen minutes. Just saying.")
    const night = calls(weather(), at(day, 23.5))
    expect(texts(topic(night, 'aurora'))).toContain('Anybody still up, look north. Lights are going pretty good tonight.')
    expect(topic(calls(weather(), noon), 'aurora')).toEqual([])
    expect(topic(calls(weather({}, { cover: 1, visibilityM: 2000 }), at(day, 23.5)), 'aurora')).toEqual([])
  })

  it('notices whether the pass is closing in or lifting', () => {
    const closing = texts(topic(calls(weather({ 'Needle Pass': { trend: 'deteriorating' } })), 'trend'))
    expect(closing).toContain('Anybody been through the pass in the last hour? ... Yeah, I turned around at the glacier. It is going down fast.')
    expect(closing).toContain("Two Alpha Kilo, base. Flight Service says Needle Pass is getting worse. Keep an out, hon.")
    const lifting = texts(topic(calls(weather({ 'Needle Pass': { trend: 'improving' } })), 'trend'))
    expect(lifting).toContain("It's lifting at Needle Pass. I can see the far side now.")
    expect(lifting.some((t) => /worse|going down/.test(t))).toBe(false)
    expect(topic(calls(weather()), 'trend')).toEqual([])
  })
})

describe('Hank on the radio', () => {
  it('names what is on the squawk sheet, and only that', () => {
    const hank = topic(calls(weather(), noon, ['plugs', 'fuel-sump']), 'hank')
    const keys = new Set(hank.map((c) => c.key))
    expect(keys).toEqual(new Set(['hank:squawk', 'hank:plugs', 'hank:fuel-sump']))
    expect(hank.every((c) => c.speaker === 'hank' && c.from === 'base')).toBe(true)
    expect(texts(hank)).toContain('Kid, Hank. That mag drop on the run-up was more than I like. Probably a fouled plug. Lean it on the ground and bring it by.')
  })

  it('keeps the old yes-or-no squawk working, and stays off the air with a clean sheet', () => {
    expect(new Set(topic(calls(weather(), noon, true), 'hank').map((c) => c.key))).toEqual(new Set(['hank:squawk']))
    expect(topic(calls(weather(), noon, false), 'hank')).toEqual([])
    expect(topic(calls(weather(), noon, []), 'hank')).toEqual([])
  })
})

describe('chatter', () => {
  it('never says the same kind of call twice running, or a line from the last few, and replays exactly', () => {
    const run = () => {
      const recent: string[] = [], out: Chatter[] = []
      for (let i = 0; i < 400; i++) {
        const minutes = noon + i * 2
        const c = chatter(rng(i), places, minutes, (p, t) => sampleFront(1997, t, p.x, p.z, p.y), [], ['battery'], new Set(), recent)
        expect(recent).not.toContain(c.key)
        if (recent.length) expect(c.key.split(':')[0]).not.toBe(recent.at(-1)!.split(':')[0])
        recent.push(c.key)
        if (recent.length > 6) recent.shift()
        out.push(c)
      }
      return out
    }
    const first = run()
    expect(run()).toEqual(first)
    expect(new Set(first.map((c) => c.key)).size).toBeGreaterThan(30)
  })

  it('joins each line with blanks from parts that say exactly the line', () => {
    const words = (s: string) => s.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean)
    const stormy = weather({ 'Needle Pass': { windX: 12, gusts: 6, trend: 'deteriorating' }, 'Loon Lake': { visibilityM: 800, ceilingM: 60 }, Tamarack: { rain: 0.6, temperatureC: 6 } })
    const all = [...calls(stormy), ...calls(stormy, at(3, 23.5), ['plugs'])]
    const joined = all.filter((c) => c.parts)
    expect(joined.length).toBeGreaterThan(100)
    for (const c of joined) expect(words(c.parts!.join(' '))).toEqual(words(c.text))
    expect(joined.find((c) => c.key === 'low:pirep')?.parts).toEqual(
      ['Pilot report,', 'Loon Lake', '. Ceiling', 'two hundred', ', visibility', 'half a mile', 'in', 'fog', '. VFR flight not recommended.'])
  })

  it('copes with no places and with weather it cannot read', () => {
    expect(chatter(rng(1), [], noon, weather(), [], true)).toMatchObject({ speaker: 'marge', from: 'base' })
    const broken = weather({}, { windX: NaN, windZ: Infinity, gusts: NaN, visibilityM: NaN, ceilingM: NaN, temperatureC: NaN, rain: NaN, trend: undefined as never })
    for (const c of calls(broken, noon, true, 200)) expect(c.text).not.toMatch(/NaN|undefined|Infinity/)
  })

  it('does not report fair skies in haze and never claims false visibility miles', () => {
    const hazy = weather({}, { visibilityM: 6563, cover: 0.2, windX: 2, windZ: 1, rain: 0, snow: 0 })
    expect(topic(calls(hazy, noon, false, 300), 'fair')).toEqual([])
    const crisp = weather({}, { visibilityM: 15000, cover: 0.1, windX: 2, windZ: 1, rain: 0, snow: 0 })
    const fairCalls = topic(calls(crisp, noon, false, 300), 'fair')
    expect(fairCalls.length).toBeGreaterThan(0)
    for (const c of fairCalls) expect(c.text).not.toMatch(/fifty miles/i)
  })
})
