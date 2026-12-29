// Anonymous traffic and reports from local conditions.

// Generated from the places in the world and the weather `observe` really has at them.
import type { Observation, Observe } from '../weather/fronts'
import type { SpeakerId } from './cast'
import { clockText, dark, daylight, hour, number } from './clock'
import { advice, words, type Ground } from './ground'
import { directions, toward, type Place } from './places'
import { int, pick, type Rng } from './rng'

export interface Weather {
  windKt?: number
  windFromDeg?: number
  visibilityKm?: number
  ceilingFt?: number
  temperatureC?: number
}
export interface Chatter {
  speaker: SpeakerId
  text: string
  from: 'sky' | { x: number; z: number }
  key: string // topic:line, what the caller keeps in `recent` so the next call says something else
  // The fixed phrases and blanks a line is joined from when it has blanks (places, numbers,
  // directions), so each phrase is voiced once. Absent for the Flight Service report and position
  // reports, which the voice inventory joins from its own vocabulary.
  parts?: readonly string[]
}

export const phonetic = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'Kilo', 'Lima', 'Mike', 'November',
  'Papa', 'Romeo', 'Sierra', 'Tango', 'Victor', 'Whiskey', 'X-ray', 'Yankee', 'Zulu']
export const digit = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Niner']
// Who flies what: the Beaver voice flies the big de Havillands, the Cessna voice the Cessnas, the
// third the Cubs and short-field airplanes.
const fleet = {
  pilotA: ['Beaver', 'Otter'],
  pilotB: ['Cessna', 'One-eighty-five', 'Two-oh-six'],
  pilotC: ['Super Cub', 'P-A eighteen', 'Helio', 'Maule'],
} as const satisfies Partial<Record<SpeakerId, readonly string[]>>
type Pilot = keyof typeof fleet
export const types: readonly string[] = Object.values(fleet).flat()
function tail(r: Rng) {
  return digit[int(r, 1, 9)] + ' ' + digit[int(r, 0, 9)] + ' ' + digit[int(r, 0, 9)] + ' ' + pick(r, phonetic)
}
const flier = (r: Rng, among: readonly Pilot[] = ['pilotA', 'pilotB', 'pilotC']) => {
  const speaker = pick(r, among)
  return { speaker, call: `${pick(r, fleet[speaker])} ${tail(r)}` }
}
const spell = (n: number | string) => String(n).split('').map((d) => digit[Number(d)].toLowerCase()).join(' ')

// Weather a station can't read (NaN, Infinity) is said as the fallback, never as words for NaN.
const finite = (v: number | undefined, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

export function weatherReport(place: Place, minutes: number, observe: Observe) {
  const w = observe(place, minutes), next = observe(place, minutes + 60)
  const wx = finite(w.windX, 0), wz = finite(w.windZ, 0)
  const wind = Math.min(59, Math.round(Math.hypot(wx, wz) * 1.944))
  const dir = Math.round(Math.atan2(-wx, wz) * 18 / Math.PI + 36) % 36 || 36
  const temp = Math.max(-59, Math.min(59, Math.round(finite(w.temperatureC, 0))))
  const precip = w.rain && w.snow ? 'Rain and snow' : w.snow ? 'Snow' : w.rain ? 'Rain' : 'Dry'
  const visibility = (meters: number) => 'Visibility ' + spell(Math.round(Math.max(0, finite(meters, 9999)))) + ' meters.'
  const trend = w.trend === 'improving' || w.trend === 'deteriorating' ? w.trend : 'steady'
  return (
    `${place.name} weather, ${spell(clockText(minutes))} local. ` +
    (wind < 1 ? 'Wind calm. ' : `Wind ${spell(String(dir).padStart(2, '0'))} zero at ${number(wind)}. `) +
    `${visibility(w.visibilityM)} Ceiling ${spell(Math.round(Math.max(0, finite(w.ceilingM, 3000)) * 3.281))} feet. ${precip}. ` +
    `Temperature ${temp < 0 ? 'minus ' : ''}${number(Math.abs(temp))}. Altimeter ${spell(Math.round(finite(w.altimeterInHg, 29.92) * 100))}. ` +
    `In one hour, ${trend}. ${visibility(next.visibilityM)}`
  )
}

// What a pilot would notice of `observe` at a strip, in the units they say it in.
export interface Sky {
  windKt: number
  gustKt: number // the peak, wind plus gust spread
  crossKt: number // straight across the strip
  from: string // the eight-point direction the wind blows from
  visibilityM: number
  ceilingFt: number
  temperatureC: number
  rain: number
  snow: number
  cover: number
  icing: number
  trend: Observation['trend']
}
export function skyAt(p: Place, w: Observation): Sky {
  const wx = finite(w.windX, 0), wz = finite(w.windZ, 0)
  const ms = Math.hypot(wx, wz)
  const across = Math.abs(wx * Math.cos(p.heading) + wz * Math.sin(p.heading)) // the strip runs along (-sin, cos)
  return {
    windKt: ms * 1.944,
    gustKt: (ms + Math.max(0, finite(w.gusts, 0))) * 1.944,
    crossKt: finite(across, 0) * 1.944,
    from: toward(-wx, -wz),
    visibilityM: Math.max(0, finite(w.visibilityM, 9999)),
    ceilingFt: Math.max(0, finite(w.ceilingM, 3000)) * 3.281,
    temperatureC: finite(w.temperatureC, 10),
    rain: finite(w.rain, 0),
    snow: finite(w.snow, 0),
    cover: finite(w.cover, 0),
    icing: finite(w.icingRisk, 0),
    trend: w.trend === 'improving' || w.trend === 'deteriorating' ? w.trend : 'steady',
  }
}
const gusty = (s: Sky) => s.gustKt - s.windKt >= 6
const windy = (s: Sky) => s.windKt >= 15 || s.gustKt >= 22 || s.crossKt >= 10
const low = (s: Sky) => s.visibilityM < 4000 || s.ceilingFt < 450 * 3.281
const wet = (s: Sky) => s.rain + s.snow > 0.1
const clear = (s: Sky) => s.cover < 0.45 && s.visibilityM >= 6000 && !wet(s)

// How pilots say numbers on the radio: knots, ceilings in hundreds, visibility in miles.
const kt = (n: number) => number(Math.min(59, Math.max(0, Math.round(n))))
function feet(ft: number) {
  const h = Math.min(59, Math.max(1, Math.round(ft / 100)))
  return h < 10 ? number(h) + ' hundred' : number(Math.floor(h / 10)) + ' thousand' + (h % 10 ? ' ' + number(h % 10) + ' hundred' : '')
}
function miles(m: number) {
  const mi = m / 1609
  return mi < 0.35 ? 'a quarter mile' : mi < 0.7 ? 'half a mile' : mi < 1.4 ? 'about a mile' : number(Math.min(20, Math.round(mi))) + ' miles'
}

// A line with blanks: the text, and the phrases and blanks the voice joins it from.
interface Say {
  text: string
  parts: string[]
}
function say(strings: TemplateStringsArray, ...blanks: (string | number | Say)[]): Say {
  const pieces = strings.flatMap((s, i) => {
    const blank = blanks[i]
    return blank === undefined ? [{ text: s, parts: [s] }] : [{ text: s, parts: [s] }, typeof blank === 'object' ? blank : { text: String(blank), parts: [String(blank)] }]
  })
  return { text: pieces.map((p) => p.text).join(''), parts: pieces.flatMap((p) => p.parts).map((s) => s.trim()).filter((s) => /[a-z0-9]/i.test(s)) }
}
type Point = { x: number; z: number }
interface Line {
  speaker: SpeakerId
  say: Say | string
  from: 'sky' | Point
}
// A kind of call and its lines, keyed so `recent` can tell them apart. Built only when chosen.
interface Topic {
  topic: string
  weight: number
  lines: () => Record<string, Line | undefined | false>
}

/** The state of a strip and what to do about it. */
function lies(g: Ground): Say {
  const state = g.end ? say`${words[g.state]} on the ${g.end} end.` : say`${words[g.state]}.`, tip = advice(g)
  return tip ? say`${state} ${tip}` : state
}
/** What Flight Service adds to a strip's weather when its surface calls for some care. */
export const groundReport = (p: Place, g: Ground) => (advice(g) ? say`Pilot report, ${p.name}. ${lies(g)}` : undefined)

export function chatter(r: Rng, places: readonly Place[], minutes: number, observe: Observe,
  recent: readonly string[] = [],
  ground?: (p: Place) => Ground | undefined, bound?: Place): Chatter {
  const base = places.find((p) => p.home) ?? places[0]
  if (!base) return { speaker: 'fss', text: 'Flight Service.', from: 'sky', key: 'fss:check' }
  const others = places.filter((p) => !p.home)
  const pass = places.find((p) => p.type === 'mountain')
  const any = others.length ? pick(r, others) : base
  const near = (p: Place, dx = 800, dz = 0): Point => ({ x: p.x + dx, z: p.z + dz })

  // The weather out there now, worst first for each kind of trouble.
  const skies = new Map<Place, Sky>()
  const sky = (p: Place) => skies.get(p) ?? skies.set(p, skyAt(p, observe(p, minutes))).get(p)!
  const out = others.length ? others : [base]
  const worst = (fit: (s: Sky) => boolean, score: (s: Sky) => number, prefer?: Place) => {
    if (prefer && fit(sky(prefer))) return prefer
    return out.filter((p) => fit(sky(p))).sort((a, b) => score(sky(b)) - score(sky(a)))[0]
  }
  const gale = worst(windy, (s) => Math.max(s.gustKt, s.crossKt * 1.5), pass)
  const scud = worst(low, (s) => -Math.min(s.visibilityM, s.ceilingFt))
  const freezing = worst((s) => (wet(s) && s.temperatureC <= 2) || s.icing > 0.3, (s) => s.icing - s.temperatureC / 10)
  const carb = worst((s) => s.rain > 0.1 && s.temperatureC > 0 && s.temperatureC < 12, (s) => s.rain)
  const cold = worst((s) => s.temperatureC <= -12, (s) => -s.temperatureC)
  const fair = worst((s) => clear(s) && s.windKt < 12 && s.visibilityM >= 10000, (s) => s.visibilityM)
  const turning = worst((s) => s.trend !== 'steady', (s) => (s.trend === 'deteriorating' ? 1 : 0), pass)
  const h = hour(minutes), { sunset, dusk } = daylight(minutes)
  const night = dark(minutes)

  const topics: Topic[] = [
    {
      topic: 'fss',
      weight: 3,
      lines: () => Object.fromEntries(places.map((p): [string, Line] => [p.id, { speaker: 'fss', say: weatherReport(p, minutes, observe), from: 'sky' }])),
    },
    {
      topic: 'traffic',
      weight: 4,
      lines: () => {
        const p = any, { speaker, call } = flier(r)
        const report = (what: string): Line => ({ speaker, say: `${p.name} traffic, ${call}, ${what}`, from: near(p) })
        return {
          inbound: report(`${number(int(r, 3, 12))} miles ${pick(r, directions)}, inbound for landing, ${p.name}.`),
          departing: report(`departing ${p.name}, ${pick(r, directions)}bound.`),
          ground: report(`on the ground at ${p.name}, clear of the strip.`),
          river: report(`over the river at ${number(int(r, 1, 3))} thousand five hundred, ${pick(r, directions)}bound, ${p.name}.`),
          final: p.type === 'bar' && report(`short final, ${p.name}, landing upstream.`),
          step: p.surface === 'water' && report(`on the step, departing ${p.name}.`),
        }
      },
    },
  ]
  // Weather pilots actually report, from what `observe` has at the strip they're talking about.
  if (gale) {
    const s = sky(gale), p = gale.name
    const { speaker, call } = flier(r, ['pilotA', 'pilotC'])
    topics.push({
      topic: 'wind',
      weight: 3,
      lines: () =>
        gale === pass
          ? {
              notch: { speaker, say: say`${p} traffic, ${call}, through the pass ${pick(r, ['eastbound', 'westbound'])}. Wind out of the ${s.from} about ${kt(s.windKt)}. Rough on the lee side. Stay on the upwind wall.`, from: near(gale) },
              jolt: gusty(s) ? { speaker: 'pilotC', say: say`Anybody headed for ${p}, it's ugly in the notch. Wind's ${s.from}, gusting ${kt(s.gustKt)}. Bumped my head twice.`, from: near(gale) } : undefined,
              pirep: {
                speaker: 'fss',
                say: gusty(s)
                  ? say`Pilot report, ${p}. ${s.gustKt >= 30 ? 'Moderate to severe' : 'Moderate'} turbulence through the pass. Wind ${s.from} at ${kt(s.windKt)}, gusting ${kt(s.gustKt)}.`
                  : say`Pilot report, ${p}. Moderate turbulence through the pass. Wind ${s.from} at ${kt(s.windKt)}.`,
                from: 'sky',
              },
            }
          : {
              across: s.crossKt >= 8 ? { speaker, say: say`${p} traffic, ${call}, on the ground at ${p}. Wind's straight across out of the ${s.from}, about ${kt(s.crossKt)}. Took me two tries.`, from: near(gale) } : undefined,
              speed: gusty(s) ? { speaker: 'pilotC', say: say`Heads up going into ${p}. Gusting ${kt(s.gustKt)} out of the ${s.from}. Carry a little extra speed.`, from: near(gale) } : undefined,
              pirep: {
                speaker: 'fss',
                say: gusty(s)
                  ? say`Pilot report, ${p} area. Moderate turbulence below two thousand. Wind ${s.from} at ${kt(s.windKt)}, gusting ${kt(s.gustKt)}.`
                  : say`Pilot report, ${p} area. Moderate turbulence below two thousand. Wind ${s.from} at ${kt(s.windKt)}.`,
                from: 'sky',
              },
            },
    })
  }
  if (scud) {
    const s = sky(scud), p = scud.name
    const { speaker, call } = flier(r, ['pilotA', 'pilotC'])
    const on = scud.surface === 'water' || scud.type === 'lodge' || scud.type === 'lake' || scud.type === 'beach' ? 'water'
      : scud.type === 'bar' ? 'river' : scud.y > 300 ? 'ridges' : 'treetops'
    const what = s.snow > 0.1 ? 'snow' : s.rain > 0.1 ? 'rain' : 'fog'
    topics.push({
      topic: 'low',
      weight: 3,
      lines: () => ({
        back: { speaker, say: say`${p} traffic, ${call}. I'm turning back. Scud's right down on the ${on} at ${p}. Maybe ${miles(s.visibilityM)}.`, from: near(scud) },
        bank: what === 'fog' && s.visibilityM < 2500 && on !== 'ridges' ? { speaker: 'pilotC', say: say`There's a fog bank sitting on ${p}. I can see the tops of the spruce and that's about it.`, from: near(scud) } : undefined,
        under: s.ceilingFt >= 300 && s.ceilingFt < 1500 ? { speaker: 'pilotB', say: say`Got in under it at ${p}. Ceiling's maybe ${feet(s.ceilingFt)} feet. I wouldn't call it VFR.`, from: near(scud) } : undefined,
        pirep: { speaker: 'fss', say: say`Pilot report, ${p}. Ceiling ${feet(s.ceilingFt)}, visibility ${miles(s.visibilityM)} in ${what}. VFR flight not recommended.`, from: 'sky' },
      }),
    })
  }
  // The snow and mud, first on the strip the player is headed for. An easy strip is news only there.
  const strip = [bound, any].find((p) => {
    const g = p && ground?.(p)
    return g && (p === bound || (g.state !== 'firm' && g.state !== 'dusted'))
  })
  const state = strip && ground?.(strip)
  if (strip && state) {
    const { speaker, call } = flier(r), p = strip.name, how = lies(state)
    topics.push({
      topic: 'ground',
      weight: advice(state) ? (strip === bound ? 4 : 2) : 0.7,
      lines: () => ({
        landed: { speaker, say: say`${p} traffic, ${call}, on the ground at ${p}. ${how}`, from: near(strip) },
      }),
    })
  }
  if (freezing || carb || cold) {
    const soft = (p: Place) => (p.surface === 'grass' || p.surface === 'tundra' ? 'The grass is slick' : ['ice', 'snow', 'rock'].includes(p.surface) ? "It's slick" : "It's soft")
    topics.push({
      topic: 'ice',
      weight: 2,
      lines: () => {
        const f = freezing && sky(freezing), c = cold && sky(cold), pilot = flier(r, ['pilotB'])
        return {
          carb: carb && { speaker: 'pilotC', say: say`Picked up some carb ice coming past ${carb.name}. Carb heat cleared it. It's that kind of day.`, from: near(carb) },
          rough: carb && { speaker: 'pilotA', say: say`Ran a little rough past ${carb.name}. Pulled the carb heat and she smoothed out. Just so you know.`, from: near(carb) },
          slush: freezing && f && f.snow > 0.1 && f.temperatureC > -3
            ? { speaker: 'pilotB', say: say`${freezing.name} traffic, ${pilot.call}, landed ${freezing.name}. Wet snow on the strip. ${soft(freezing)}, keep the tail light.`, from: near(freezing) } : undefined,
          glaze: freezing && f && (f.rain > 0.1 || f.icing > 0.3)
            ? { speaker: 'pilotC', say: say`Ice on the struts coming out of ${freezing.name}. I'm going home.`, from: near(freezing) } : undefined,
          start: cold && c && { speaker: 'pilotA', say: say`Minus ${kt(-c.temperatureC)} at ${cold.name} this morning. Took me forty minutes with the heater to get it to start.`, from: near(cold) },
        }
      },
    })
  }
  // Light: getting down before dark, and the northern lights on a clear night.
  const before = Math.round((sunset - h) * 60), left = Math.round((dusk - h) * 60)
  if (left > 5 && before < 45) {
    const p = any, pilot = flier(r, ['pilotA', 'pilotB'])
    topics.push({
      topic: 'dusk',
      weight: 1.5,
      lines: () => ({
        shadows: { speaker: 'pilotC', say: "Long shadows in the valley already. I'm getting down while I can still see the bars.", from: near(p) },
        barn: { speaker: pilot.speaker, say: say`${p.name} traffic, ${pilot.call}, departing ${p.name}. Last one out tonight. Headed for the barn.`, from: near(p) },
      }),
    })
  }
  const lit = night && clear(sky(base)) ? base : night ? worst(clear, (s) => -s.cover) : undefined
  if (lit) {
    topics.push({
      topic: 'aurora',
      weight: 1.5,
      lines: () => ({
        north: { speaker: 'pilotC', say: 'Anybody still up, look north. Lights are going pretty good tonight.', from: 'sky' },
        green: { speaker: 'pilotA', say: say`Northern lights are out over ${lit.name}. Green, all the way across.`, from: near(lit) },
      }),
    })
  }
  if (fair && !night)
    topics.push({ topic: 'fair', weight: 1, lines: () => ({ smooth: { speaker: 'pilotB', say: say`Smooth air and clear skies over ${fair.name}. Doesn't happen often this time of year.`, from: near(fair) } }) })
  // Pilots notice which way it's going.
  if (turning) {
    const s = sky(turning), p = turning.name
    topics.push({
      topic: 'trend',
      weight: 2,
      lines: () =>
        s.trend === 'deteriorating'
          ? {
              glacier: turning === pass
                ? { speaker: 'pilotA', say: 'Anybody been through the pass in the last hour? ... Yeah, I turned around at the glacier. It is going down fast.', from: near(turning, 0, 600) } : undefined,
              filling: { speaker: 'pilotC', say: say`It's filling in behind me at ${p}. Whoever's next better go now or wait till tomorrow.`, from: near(turning) },
              pirep: { speaker: 'fss', say: say`Pilot report, ${p}. Conditions deteriorating. Ceilings lowering.`, from: 'sky' },
            }
          : {
              lifting: { speaker: 'pilotA', say: say`It's lifting at ${p}. I can see the far side now.`, from: near(turning) },
              breaking: { speaker: 'pilotB', say: say`Looks like it's breaking up over ${p}. Couple more hours and it'll be fine.`, from: near(turning) },
            },
    })
  }

  // Another kind of call than the last one, with a line not said lately. Only when every kind has
  // run out does a recent line come round again.
  const last = recent.at(-1)?.split(':')[0]
  const open = topics.filter((t) => t.topic !== last)
  let choices = open.length ? open : topics
  let topic: Topic, lines: [string, Line][], fresh: [string, Line][]
  do {
    let x = r() * choices.reduce((s, t) => s + t.weight, 0)
    topic = choices.find((t) => (x -= t.weight) < 0) ?? choices[0]
    lines = Object.entries(topic.lines()).filter((e): e is [string, Line] => !!e[1])
    fresh = lines.filter(([id]) => !recent.includes(topic.topic + ':' + id))
    choices = choices.filter((t) => t !== topic)
  } while (!fresh.length && choices.length)
  const [id, line] = pick(r, fresh.length ? fresh : lines)
  const said = typeof line.say === 'string' ? { text: line.say } : line.say
  return { speaker: line.speaker, ...said, from: line.from, key: topic.topic + ':' + id }
}
