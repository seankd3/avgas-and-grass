// Every line the career can speak, as the clips to render for it (see src/voice/library.ts).
// A line whose blanks are all known in advance (the callsign, story places, the places a rescue
// can actually happen at) is rendered whole for each way it can come out. Blanks that change every
// time (a time of day, a fare, a customer, a load) split the line: the fixed parts are rendered as
// clips and the blank is joined from a small vocabulary of words and names.
//
// Run by tools/voices/build.mjs. src/voice/coverage.test.ts checks real generated traffic against
// the rendered manifest, so a new line or a changed template shows up as a test failure.
import { cast, customers, callsign, shortCall, type SpeakerId } from '../../src/career/cast'
import { sampleFront, type Observation } from '../../src/weather/fronts'
import { chatter, digit, groundReport, phonetic, types } from '../../src/career/chatter'
import { drags, stuck, words, type State } from '../../src/career/ground'
import { at, number } from '../../src/career/clock'
import type { Work } from '../../src/career/economy'
import { stock } from '../../src/career/loadsheet'
import { firstNames, generateBoard, lastNames } from '../../src/career/missions'
import { dispatch } from '../../src/career/model'
import { directions, placesFrom, type Place } from '../../src/career/places'
import { told } from '../../src/career/recall'
import { rng } from '../../src/career/rng'
import { routineBeats, scenarios, type Beat, type Line, type Scenario, type World } from '../../src/career/scenarios'
import { chapters, named, scenes } from '../../src/career/story'
import { altitude, strips } from '../../src/land'
import { spell } from '../../src/voice/library'
import { loadRegion, region } from '../../src/worldsim'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

// Rescues are set on real ground, so the lines depend on the land the game ships.
if (!region) await loadRegion(async name => gunzipSync(await readFile(new URL(`../../public/worldsim/${name}.bin`, import.meta.url))))

export interface Item {
  speaker: SpeakerId
  text: string
}

export const places: Place[] = placesFrom(strips)
const base = places.find((p) => p.home) ?? places[0]
const constants = { call: callsign, short: shortCall }
// Blanks that change from one telling to the next.
const changing = ['time', 'pay', 'customer', 'title', 'load', 'left']

// The places and names each scenario can be built with, from building it many times.
function assignments(s: Scenario): Record<string, string>[] {
  const seen = new Map<string, Record<string, string>>()
  for (let i = 0; i < 400; i++) {
    const r = rng(9001 + i * 7919)
    const w: World = { places, base, now: at(2 + (i % 30), 5 + (i % 17)), altitude }
    let b
    try {
      b = s.build(r, w)
    } catch {
      continue
    }
    if (!b) continue
    const vars: Record<string, string> = { ...constants, to: b.to.name, from: b.from.name, ...b.vars }
    if (b.search && !vars.near) vars.near = places.find((p) => p.id === b.search!.near)?.name ?? ''
    seen.set(JSON.stringify(vars), vars)
  }
  return [...seen.values()]
}

// The parts of a filled line that are rendered as they stand.
function parts(text: string, vars: Record<string, string>) {
  const filled = text.replace(/\{(\w+)\}/g, (m, k: string) => (changing.includes(k) ? m : (vars[k] ?? '')))
  return filled
    .split(/\{\w+\}/)
    .map((s) => s.replace(/^[\s.,;:!?]+/, '').trim())
    .filter((s) => /[a-z0-9]/i.test(s))
}

// Board titles, customers and loads as Marge says them.
function boardWords() {
  const titles = new Set<string>()
  const ctx = { seed: 1, serial: 1, standing: 50, reputation: () => 50, kit: stock, weather: 1 }
  for (let d = 1; d < 200; d++) for (const j of generateBoard(places, d, { ...ctx, seed: d })) titles.add(j.title.toLowerCase())
  titles.add('hunter pickup').add('fisherman pickup')
  const loads = ["Freight's on the pad by the office.", 'is waiting by the hangar.']
  for (const p of places) loads.push(`The load's waiting at ${p.name}.`, `is waiting at ${p.name}.`)
  return [...titles, ...Object.values(customers).map((c) => c.name), ...loads, ...firstNames, ...lastNames]
}
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => number(from + i))
const vocab: Record<string, () => string[]> = {
  time: () => [...numbers(1, 59), 'oh', "o'clock", 'in the morning', 'tonight'],
  pay: () => [...Array.from({ length: 19 }, (_, i) => spell(i + 1)), ...[2, 3, 4, 5, 6, 7, 8, 9].map((t) => spell(t * 10)), 'hundred', 'thousand', 'dollars'],
  left: () => numbers(1, 20),
  customer: boardWords,
  title: boardWords,
  load: boardWords,
}

// Flight Service weather and other pilots' position reports are built from parts (chatter.ts).
const spokenDigits = [...digit, 'Zero', 'Niner']
const weatherWords = () => [
  ...places.map((p) => `${p.name} weather,`), ...places.map((p) => p.name),
  ...spokenDigits, 'local.', 'Wind calm.', 'Wind', 'zero at', ...numbers(0, 59), 'Visibility', 'one zero', 'one quarter',
  'meters.', 'feet.', 'Rain.', 'Snow.', 'Rain and snow.', 'Dry.', 'Altimeter', 'In one hour,', 'improving.', 'steady.', 'deteriorating.',
  'Ceiling', 'thousand broken.', 'Sky clear.', 'Temperature', 'minus', 'Altimeter two niner',
  ...directions, 'hundred', 'thousand', 'miles', 'a quarter mile', 'half a mile', 'about a mile',
]
const trafficWords = () => [
  ...places.map((p) => `${p.name} traffic,`), ...places.map((p) => p.name),
  ...types, ...digit, ...phonetic, ...numbers(0, 59), 'miles', ...directions, 'inbound for landing,', 'departing',
  ...directions.map((d) => d + 'bound.'), 'on the ground at', 'clear of the strip.', 'over the river at', 'thousand five hundred,',
  'short final,', 'landing upstream.', 'on the step, departing',
  'hundred', 'thousand', 'a quarter mile', 'half a mile', 'about a mile',
]
const allWork: Work[] = [
  'damage', 'airframe', 'gear', 'prop', 'inspection', 'plugs',
  'alternator', 'battery', 'fuel-sump', 'fuel-filter', 'tires', 'overhaul',
]
const callTail = new RegExp(`^(?:${types.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}) `)
const dynamicBlank = (part: string) =>
  callTail.test(part) ||
  /^(?:a quarter mile|half a mile|about a mile|\w+(?: \w+)* (?:miles|hundred|thousand(?: \w+ hundred)?))$/.test(part) ||
  directions.includes(part) ||
  places.some((p) => p.name === part) ||
  numbers(0, 59).includes(part)

const baseObs: Observation = {
  windX: 2, windZ: 1, gusts: 0, visibilityM: 12000, ceilingM: 2500, temperatureC: 8,
  rain: 0, snow: 0, cover: 0.2, icingRisk: 0, altimeterInHg: 29.92, trend: 'steady',
}
const forcedWeathers: Observation[] = [
  { ...baseObs, windX: 12, windZ: 4, gusts: 8, trend: 'deteriorating' }, // gale + gusty
  { ...baseObs, windX: 10, windZ: 0, gusts: 0, trend: 'improving' }, // steady wind
  { ...baseObs, visibilityM: 1200, ceilingM: 240, cover: 1, trend: 'deteriorating' }, // fog scud
  { ...baseObs, visibilityM: 2000, ceilingM: 320, rain: 0.6, cover: 0.9, temperatureC: 5, trend: 'deteriorating' }, // rain + carb ice
  { ...baseObs, visibilityM: 2200, ceilingM: 350, snow: 0.5, temperatureC: -1, icingRisk: 0.5, cover: 0.9, trend: 'steady' }, // wet snow + freezing
  { ...baseObs, temperatureC: -18, cover: 0.2, trend: 'improving' }, // deep cold + lifting
  { ...baseObs, temperatureC: -2, cover: 0.1, windX: 1, windZ: 0, trend: 'steady' }, // morning frost / clear night
  { ...baseObs, temperatureC: 12, cover: 0.1, windX: 2, windZ: 1, trend: 'steady' }, // fair
]

export function inventory(): Item[] {
  const out = new Map<string, Item>()
  const add = (speaker: SpeakerId, text: string) => out.set(speaker + '\u0000' + text, { speaker, text })
  const blanks = new Map<SpeakerId, Set<string>>()
  const lines = (list: Line[] | undefined, sets: Record<string, string>[]) => {
    for (const [speaker, text] of list ?? []) {
      for (const k of text.match(/\{(\w+)\}/g) ?? []) {
        const name = k.slice(1, -1)
        if (changing.includes(name)) blanks.get(speaker)?.add(name) ?? blanks.set(speaker, new Set([name]))
      }
      for (const vars of sets) for (const p of parts(text, vars)) add(speaker, p)
    }
  }
  const beats = (list: Beat[], sets: Record<string, string>[]) => list.forEach((b) => lines(b.say, sets))

  for (const s of [...scenarios, ...chapters]) beats(s.beats, assignments(s))
  // Routine jobs go anywhere.
  beats(routineBeats, places.map((p) => ({ ...constants, to: p.name, from: p.name })))
  const story = { ...constants, ...named(places) }
  for (const s of scenes) lines(s.say, [story])

  // Chatter: fixed calls whole, templated lines by their fixed parts, weather and traffic from vocabulary.
  const recordChatter = (c: ReturnType<typeof chatter>) => {
    if (c.speaker === 'fss' && / weather, /.test(c.text)) return
    if (types.some((t) => c.text.includes(' traffic, ' + t + ' ')) && !c.parts) return // a position report
    if (c.parts) {
      for (const part of c.parts) if (!dynamicBlank(part)) add(c.speaker, part)
    } else {
      add(c.speaker, c.text)
    }
  }
  for (let i = 0; i < 6000; i++) {
    const r = rng(i * 31 + 7)
    const memory = i % 3 ? [] : [{ at: 0, scenario: ['pass-antibiotics', 'fish-camp-medevac', 'x'][i % 9 % 3], saved: true, text: '', place: '' }]
    const work = i % 4 === 0 ? allWork.slice((i / 4 * 3) % allWork.length, ((i / 4 * 3) % allWork.length) + 3) : i % 2 === 0
    recordChatter(chatter(r, places, 2000 + (i % 1440) + (i % 3) * 1440, (p, t) => sampleFront(i, t, p.x, p.z, p.y), memory, work))
  }
  // Forced weather regimes + times of day (morning frost, dusk, night aurora) so every weather PIREP is inventoried.
  const times = [1440 + 7 * 60, 1440 + 14 * 60, 1440 + 21 * 60 + 20, 1440 + 22 * 60 + 10, 1440 + 23 * 60 + 30]
  for (let w = 0; w < forcedWeathers.length; w++) {
    const obs = forcedWeathers[w]
    for (let t = 0; t < times.length; t++) {
      for (let i = 0; i < 120; i++) {
        const r = rng(70001 + w * 997 + t * 131 + i * 17)
        const work = allWork.slice((i * 3) % allWork.length, ((i * 3) % allWork.length) + 3)
        // Vary whether pass/mine/base are isolated so place-specific lines (pass rotor, mine lifting/cold) are all hit.
        const observe = (p: Place) =>
          i % 4 === 0 && p.type === 'mountain'
            ? baseObs
            : i % 4 === 1
              ? p.type === 'mine'
                ? obs
                : baseObs
              : obs
        recordChatter(chatter(r, places, times[t], observe, [], work))
      }
    }
  }
  // Every state of a strip, and what to do about it.
  for (const state of Object.keys(words) as State[]) for (const held of [0, drags, stuck]) {
    const ground = { state, held, end: 'north' }
    for (const bound of places) for (const part of groundReport(bound, ground)?.parts ?? []) if (!dynamicBlank(part)) add('fss', part)
    for (let i = 0; i < 60; i++) recordChatter(chatter(rng(90001 + i * 17), places, times[1], () => baseObs, [], false, undefined, undefined, () => ground, places[i % 2]))
  }
  for (const w of Object.values(dispatch)) add('marge', w)
  for (const list of Object.values(told)) for (const t of list) for (const w of [t.radio, t.person]) if (w) add(t.who, w)
  for (const w of weatherWords()) add('fss', w)
  for (const s of ['pilotA', 'pilotB', 'pilotC'] as const) for (const w of trafficWords()) add(s, w)
  for (const p of places) {
    add('marge', p.name)
    add('bev', p.name)
    add('lloyd', p.name)
  }
  for (const n of numbers(0, 59)) {
    add('marge', n)
    add('lloyd', n)
  }
  for (const d of directions) add('hank', d)

  // Words for the blanks each speaker fills.
  for (const [speaker, set] of blanks) for (const k of set) for (const w of vocab[k]()) add(speaker, w)
  // A call that didn't get through is sent again with this in front (radio.ts).
  for (const speaker of Object.keys(cast) as SpeakerId[]) add(speaker, 'I say again.')
  return [...out.values()]
}
