// Every line the career can speak, as the clips to render for it (see src/voice/library.ts).
// A line whose blanks are all known in advance (the callsign, story places, the places a rescue
// can actually happen at) is rendered whole for each way it can come out. Blanks that change every
// time (a time of day, a fare, a customer, a load) split the line: the fixed parts are rendered as
// clips and the blank is joined from a small vocabulary of words and names.
//
// Run by tools/voices/build.mjs. src/voice/coverage.test.ts checks real generated traffic against
// the rendered manifest, so a new line or a changed template shows up as a test failure.
import { cast, customers, callsign, shortCall, type SpeakerId } from '../../src/career/cast'
import { sampleFront } from '../../src/weather/fronts'
import { chatter, digit, directions, phonetic, types } from '../../src/career/chatter'
import { at, number } from '../../src/career/clock'
import { stock } from '../../src/career/loadsheet'
import { firstNames, generateBoard, lastNames } from '../../src/career/missions'
import { dispatch } from '../../src/career/model'
import { placesFrom, type Place } from '../../src/career/places'
import { rng } from '../../src/career/rng'
import { routineBeats, scenarios, type Beat, type Line, type Scenario, type World } from '../../src/career/scenarios'
import { chapters, named, scenes } from '../../src/career/story'
import { altitude, strips } from '../../src/land'
import { spell } from '../../src/voice/library'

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
  ...places.map((p) => `${p.name} weather,`),
  ...spokenDigits, 'local.', 'Wind calm.', 'Wind', 'zero at', ...numbers(0, 59), 'Visibility', 'one zero', 'one quarter',
  'meters.', 'feet.', 'Rain.', 'Snow.', 'Rain and snow.', 'Dry.', 'Altimeter', 'In one hour,', 'improving.', 'steady.', 'deteriorating.',
  'Ceiling', 'thousand broken.', 'Sky clear.', 'Temperature', 'minus', 'Altimeter two niner',
]
const trafficWords = () => [
  ...places.map((p) => `${p.name} traffic,`), ...places.map((p) => p.name),
  ...types, ...digit, ...phonetic, ...numbers(1, 12), 'miles', ...directions, 'inbound for landing,', 'departing',
  ...directions.map((d) => d + 'bound.'), 'on the ground at', 'clear of the strip.', 'over the river at', 'thousand five hundred,',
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

  // Chatter: the fixed calls whole, weather and traffic from parts.
  for (let i = 0; i < 6000; i++) {
    const r = rng(i * 31 + 7)
    const memory = i % 3 ? [] : [{ at: 0, scenario: ['pass-antibiotics', 'fish-camp-medevac', 'x'][i % 9 % 3], saved: true, text: '', place: '' }]
    const c = chatter(r, places, 2000 + (i % 1440) + (i % 3) * 1440, (p, t) => sampleFront(i, t, p.x, p.z, p.y), memory, i % 2 === 0)
    if (c.speaker === 'fss' && / weather, /.test(c.text)) continue
    if (types.some((t) => c.text.includes(' traffic, ' + t + ' '))) continue // a position report
    add(c.speaker, c.text)
  }
  for (const w of Object.values(dispatch)) add('marge', w)
  for (const w of weatherWords()) add('fss', w)
  for (const s of ['pilotA', 'pilotB', 'pilotC'] as const) for (const w of trafficWords()) add(s, w)

  // Words for the blanks each speaker fills.
  for (const [speaker, set] of blanks) for (const k of set) for (const w of vocab[k]()) add(speaker, w)
  // A call that didn't get through is sent again with this in front (radio.ts).
  for (const speaker of Object.keys(cast) as SpeakerId[]) add(speaker, 'I say again.')
  return [...out.values()]
}
