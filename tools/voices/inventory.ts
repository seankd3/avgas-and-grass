// Every line the career can speak, as the clips to render for it (see src/voice/library.ts).
// Run by tools/voices/build.mjs. src/voice/voice.test.ts checks real generated traffic against
// the rendered manifest, so a new line or a changed template shows up as a test failure.
import { cast, type SpeakerId } from '../../src/career/cast'
import { sampleFront, type Observation } from '../../src/weather/fronts'
import { chatter, digit, groundReport, phonetic, types } from '../../src/career/chatter'
import { drags, stuck, words, type State } from '../../src/career/ground'
import { number } from '../../src/career/clock'
import { dispatch } from '../../src/career/model'
import { directions, placesFrom, type Place } from '../../src/career/places'
import { rng } from '../../src/career/rng'
import { strips } from '../../src/land'
import { loadRegion, region } from '../../src/worldsim'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

// Reports refer to the strips in the shipped world.
if (!region) await loadRegion(async name => gunzipSync(await readFile(new URL(`../../public/worldsim/${name}.bin`, import.meta.url))))

export interface Item {
  speaker: SpeakerId
  text: string
}

export const places: Place[] = placesFrom(strips)
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => number(from + i))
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
    recordChatter(chatter(r, places, 2000 + (i % 1440) + (i % 3) * 1440, (p, t) => sampleFront(i, t, p.x, p.z, p.y)))
  }
  // Forced weather regimes + times of day (morning frost, dusk, night aurora) so every weather PIREP is inventoried.
  const times = [1440 + 7 * 60, 1440 + 14 * 60, 1440 + 21 * 60 + 20, 1440 + 22 * 60 + 10, 1440 + 23 * 60 + 30]
  for (let w = 0; w < forcedWeathers.length; w++) {
    const obs = forcedWeathers[w]
    for (let t = 0; t < times.length; t++) {
      for (let i = 0; i < 120; i++) {
        const r = rng(70001 + w * 997 + t * 131 + i * 17)
        // Vary whether pass/mine/base are isolated so place-specific lines (pass rotor, mine lifting/cold) are all hit.
        const observe = (p: Place) =>
          i % 4 === 0 && p.type === 'mountain'
            ? baseObs
            : i % 4 === 1
              ? p.type === 'mine'
                ? obs
                : baseObs
              : obs
        recordChatter(chatter(r, places, times[t], observe))
      }
    }
  }
  // Every state of a strip, and what to do about it.
  for (const state of Object.keys(words) as State[]) for (const held of [0, drags, stuck]) {
    const ground = { state, held, end: 'north' }
    for (const bound of places) for (const part of groundReport(bound, ground)?.parts ?? []) if (!dynamicBlank(part)) add('fss', part)
    for (let i = 0; i < 60; i++) recordChatter(chatter(rng(90001 + i * 17), places, times[1], () => baseObs, [], () => ground, places[i % 2]))
  }
  for (const w of Object.values(dispatch)) add('fss', w)
  for (const w of weatherWords()) add('fss', w)
  for (const s of ['pilotA', 'pilotB', 'pilotC'] as const) for (const w of trafficWords()) add(s, w)
  // A call that didn't get through is sent again with this in front (radio.ts).
  for (const speaker of Object.keys(cast) as SpeakerId[]) add(speaker, 'I say again.')
  return [...out.values()]
}
