// Background traffic on the radio between calls: area weather, other pilots' position reports and
// what they see out there, lodges and camps ordering things from the base, Hank about the airplane.
// Generated from the places in the world and the weather `observe` really has at them.
import type { Observation, Observe } from '../weather/fronts'
import { callsign, shortCall, type SpeakerId } from './cast'
import { clockText, dark, daylight, hour, number } from './clock'
import type { Work } from './economy'
import { advice, words, type Ground } from './ground'
import type { Memory } from './model'
import { directions, toward, type Place } from './places'
import { recall } from './recall'
import { int, pick, type Rng } from './rng'
import type { From } from './scenarios'
import { cast, homes } from './story'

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
  from: From | { x: number; z: number }
  key: string // topic:line, what the caller keeps in `recent` so the next call says something else
  // The fixed phrases and blanks a line is joined from when it has blanks (places, numbers,
  // directions), so each phrase is voiced once. Absent for the Flight Service report and position
  // reports, which the voice inventory joins from its own vocabulary.
  parts?: readonly string[]
  once?: string // heard only once per career session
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
  from: From | Point
  once?: string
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

// The squawk sheet's line, as Hank says it on the radio.
const hankOn: Record<Work, string> = {
  damage: "Kid, Hank. I saw what's hanging off the airplane. Bring it straight to the shop and don't fly it anywhere else.",
  airframe: "Kid, Hank. Couple new wrinkles in the belly skin. Land it like you're paying for it. You are.",
  gear: 'Kid, Hank. Gear legs took a beating. Land it soft till I get a look.',
  prop: "Kid, Hank. There's a nick in the prop. Don't run it up over loose gravel, and bring it by so I can dress it.",
  inspection: "Kid, Hank. You're over on the hundred-hour. Bring it in. The feds don't care how busy you are.",
  plugs: 'Kid, Hank. That mag drop on the run-up was more than I like. Probably a fouled plug. Lean it on the ground and bring it by.',
  alternator: "Kid, Hank. Watch the ammeter. That belt's slipping. If it shows a discharge, shed what you don't need and come home.",
  battery: "Kid, Hank. Battery's cranking slow, and it's only getting colder. Bring it by before it quits on you somewhere.",
  'fuel-sump': 'Kid, Hank. Drum fuel out there carries water. Sump it every stop, not just the first one, till it comes up clean.',
  'fuel-filter': "Kid, Hank. Your gascolator screen's due. If she runs rough at full power, that's what it is. Don't push it.",
  tires: 'Kid, Hank. Those tires are down to the cord. Easy on the brakes on the gravel.',
  overhaul: "Kid, Hank. That engine's past TBO. It'll run till it doesn't. Let's talk about the overhaul.",
}

// `squawk` is the squawk sheet (economy.squawks), or just whether it has anything on it.
// `ground` tells the state of a strip, and `bound` is the one the player's work goes to next.
// `recent` is the keys of the last few calls, newest last: the next call is another kind of
// call than the last, and doesn't repeat any line in `recent` while it has another to say.
export function chatter(r: Rng, places: readonly Place[], minutes: number, observe: Observe, memory: readonly Memory[],
  squawk: boolean | readonly Work[], heard: ReadonlySet<string> = new Set(), recent: readonly string[] = [],
  ground?: (p: Place) => Ground | undefined, bound?: Place): Chatter {
  const base = places.find((p) => p.home) ?? places[0]
  if (!base) return { speaker: 'marge', text: `${shortCall}, base. Just a radio check. You're loud and clear here.`, from: 'base', key: 'marge:check' }
  const others = places.filter((p) => !p.home)
  const lodge = places.find((p) => p.type === 'lodge')
  const pass = places.find((p) => p.type === 'mountain')
  const mine = places.find((p) => p.type === 'mine')
  const any = others.length ? pick(r, others) : base
  const bars = others.filter((p) => p.type === 'bar') // gravel bars on a river
  const fuelled = others.filter((p) => p.fuelPrice !== null)
  const posts = others.filter((p) => p.post)
  const h = hour(minutes)
  const near = (p: Place, dx = 800, dz = 0): Point => ({ x: p.x + dx, z: p.z + dz })
  const at = (p: Place) => ({ x: p.x, z: p.z })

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
  const home = sky(base)
  const { sunset, dusk } = daylight(minutes)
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
    {
      topic: 'remark',
      weight: 2.5,
      lines: () => {
        const bar = bars.length ? pick(r, bars) : undefined
        const gas = fuelled.length ? pick(r, fuelled) : undefined
        const post = posts.length ? pick(r, posts) : undefined
        const pilot = flier(r)
        return {
          bluff: { speaker: 'pilotC', say: 'Watch it around the bluff, got some moderate chop down low.', from: near(any, 0, 600) },
          moose: { speaker: 'pilotA', say: "There's a cow and calf moose on the strip at " + any.name + '. Go around if you see them.', from: near(any, 0, 600) },
          bear: bar && { speaker: 'pilotC', say: say`Bear on the bar at ${bar.name}. Sow and two cubs, right at the far end.`, from: near(bar) },
          river: bar && { speaker: 'pilotB', say: say`River's dropped. ${bar.name} is long and dry on the upstream end now.`, from: near(bar) },
          drift: bar && { speaker: 'pilotA', say: say`There's new driftwood on the lower end of ${bar.name}. Land long.`, from: near(bar) },
          gas: gas && { speaker: 'pilotC', say: say`Anybody know if ${gas.name} has gas? ... Last I heard, two drums, and one of them had water in it.`, from: 'sky' },
          mail: post && { speaker: pilot.speaker, say: say`Spruce Creek base, ${pilot.call}. I've got a sack of ${post.name} mail that came up with me by mistake. I'll leave it on your counter.`, from: near(base) },
        }
      },
    },
    {
      topic: 'bev',
      weight: lodge ? 1.5 : 0.5,
      lines: () => {
        const from = lodge ? at(lodge) : 'sky'
        const name = lodge?.name ?? 'Kettle River Lodge'
        return {
          order: { speaker: 'bev', say: `Spruce Creek base, ${name}. Marge, next time your pilot comes our way we need two cases of white gas, a box of twelve-gauge, and the mail if there is any.`, from },
          drums: { speaker: 'bev', say: say`Marge, ${name}. We're down to two drums of avgas. Tell your pilot not to count on us for a full load.`, from },
          bear: { speaker: 'bev', say: say`Spruce Creek, ${name}, Bev. Bear's been in the garbage again. If your pilot lands here, stay by the airplane till somebody walks down.`, from },
          hunters: { speaker: 'bev', say: say`Spruce Creek, ${name}. Ray's hunters want out a day early. Weather, they say. I think it's my cooking.`, from },
        }
      },
    },
    {
      topic: 'marge',
      weight: 1.5,
      lines: () => ({
        coffee: { speaker: 'marge', say: `${shortCall}, Spruce Creek. Hank says the coffee's on, if you're passing by.`, from: 'base' },
        check: { speaker: 'marge', say: `${shortCall}, base. Just a radio check. You're loud and clear here.`, from: 'base' },
        bank: { speaker: 'marge', say: `${shortCall}, base. Bank called again. I told them you were flying.`, from: 'base' },
        fuel: { speaker: 'marge', say: `${shortCall}, base. Fuel truck came. Drums are full and Hank's happy about it.`, from: 'base' },
        shed: { speaker: 'marge', say: `${shortCall}, base. Walt says the freight shed's full. Whatever you can carry, take.`, from: 'base' },
        moose: { speaker: 'marge', say: 'Spruce Creek traffic, base. Moose in the willows off the south end. Look before you land.', from: 'base' },
      }),
    },
  ]
  if (mine)
    topics.push({
      topic: 'lloyd',
      weight: 1,
      lines: () => ({
        parts: { speaker: 'lloyd', say: `Spruce Creek base, ${mine.name}. Lloyd here. Tell Walt the D-eight parts didn't come on the last load. Can somebody check the freight shed?`, from: at(mine) },
        diesel: { speaker: 'lloyd', say: say`Spruce Creek base, ${mine.name}. Lloyd. Two drums of diesel on the next load. And the cook wants eggs.`, from: at(mine) },
        strip: { speaker: 'lloyd', say: "Marge, Lloyd. Strip's dragged. Rocks are where we left them. Uphill's still uphill.", from: at(mine) },
      }),
    })
  const sheet = typeof squawk === 'boolean' ? [] : squawk
  if (squawk === true || sheet.length)
    topics.push({
      topic: 'hank',
      weight: 2,
      lines: () => ({
        squawk: { speaker: 'hank', say: `${shortCall}, this is Hank at the shop. Come see me about that squawk when you get in. I don't like the sound of it.`, from: 'base' },
        ...Object.fromEntries(sheet.slice(0, 3).map((w): [string, Line] => [w, { speaker: 'hank', say: hankOn[w], from: 'base' }])),
      }),
    })
  if (h > 21 || h < 6) topics.push({ topic: 'bed', weight: 1, lines: () => ({ bed: { speaker: 'marge', say: `${callsign}, Spruce Creek. I'm going to bed. Radio's on if you need me.`, from: 'base' } }) })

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
              tie: windy(home) ? { speaker: 'hank', say: say`Kid, Hank. Wind's picking up out of the ${home.from}. Tie it down good wherever you end up.`, from: 'base' } : undefined,
            },
    })
  }
  if (scud) {
    const s = sky(scud), p = scud.name
    const { speaker, call } = flier(r, ['pilotA', 'pilotC'])
    const on = scud.surface === 'water' || scud.type === 'lodge' || scud.type === 'lake' || scud.type === 'beach' ? 'water'
      : bars.includes(scud) ? 'river' : scud.y > 300 ? 'ridges' : 'treetops'
    const what = s.snow > 0.1 ? 'snow' : s.rain > 0.1 ? 'rain' : 'fog'
    topics.push({
      topic: 'low',
      weight: 3,
      lines: () => ({
        back: { speaker, say: say`${p} traffic, ${call}. I'm turning back. Scud's right down on the ${on} at ${p}. Maybe ${miles(s.visibilityM)}.`, from: near(scud) },
        bank: what === 'fog' && s.visibilityM < 2500 && on !== 'ridges' ? { speaker: 'pilotC', say: say`There's a fog bank sitting on ${p}. I can see the tops of the spruce and that's about it.`, from: near(scud) } : undefined,
        under: s.ceilingFt >= 300 && s.ceilingFt < 1500 ? { speaker: 'pilotB', say: say`Got in under it at ${p}. Ceiling's maybe ${feet(s.ceilingFt)} feet. I wouldn't call it VFR.`, from: near(scud) } : undefined,
        pirep: { speaker: 'fss', say: say`Pilot report, ${p}. Ceiling ${feet(s.ceilingFt)}, visibility ${miles(s.visibilityM)} in ${what}. VFR flight not recommended.`, from: 'sky' },
        relay: { speaker: 'marge', say: say`${shortCall}, base. Somebody just turned around at ${p}. Says it's down on the ${on}. Your call, hon.`, from: 'base' },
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
        relay: strip === base
          ? { speaker: 'marge', say: say`${shortCall}, base. Here's the strip at home. ${how}`, from: 'base' }
          : { speaker: 'marge', say: say`${shortCall}, base. Somebody was just into ${p}. ${how}`, from: 'base' },
      }),
    })
  }
  if (freezing || carb || cold || home.temperatureC <= -12) {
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
          heat: freezing && { speaker: 'hank', say: 'Kid, Hank. Wet and right around freezing. Pull the carb heat before you need it, not after.', from: 'base' },
          preheat: home.temperatureC <= -12
            ? { speaker: 'marge', say: say`${shortCall}, base. It's minus ${kt(-home.temperatureC)} here. Hank's got the Herman Nelson out if you need a preheat.`, from: 'base' } : undefined,
          start: cold && c && cold !== mine && { speaker: 'pilotA', say: say`Minus ${kt(-c.temperatureC)} at ${cold.name} this morning. Took me forty minutes with the heater to get it to start.`, from: near(cold) },
          howes: cold === mine && mine && c && { speaker: 'lloyd', say: say`Spruce Creek base, ${mine.name}. Minus ${kt(-c.temperatureC)} up here and the diesel's gelling. Put a case of Howes on the next load.`, from: at(mine) },
        }
      },
    })
  }
  if (h < 10 && !night && home.temperatureC <= 0 && !wet(home))
    topics.push({ topic: 'frost', weight: 1.5, lines: () => ({ frost: { speaker: 'hank', say: "Kid, Hank. Frost on the wings this morning. Get every bit of it off. I don't care if you're late.", from: 'base' } }) })
  // Light: getting down before dark, and the northern lights on a clear night.
  const before = Math.round((sunset - h) * 60), left = Math.round((dusk - h) * 60)
  if (left > 5 && before < 45) {
    const p = any, pilot = flier(r, ['pilotA', 'pilotB'])
    topics.push({
      topic: 'dusk',
      weight: 1.5,
      lines: () => ({
        sun: before > 5
          ? { speaker: 'marge', say: say`${shortCall}, base. Sun's down in about ${kt(before)} minutes. Just saying.`, from: 'base' }
          : { speaker: 'marge', say: say`${shortCall}, base. Sun's down. You've got maybe ${kt(left)} minutes of good light.`, from: 'base' },
        shadows: { speaker: 'pilotC', say: "Long shadows in the valley already. I'm getting down while I can still see the bars.", from: near(p) },
        barn: { speaker: pilot.speaker, say: say`${p.name} traffic, ${pilot.call}, departing ${p.name}. Last one out tonight. Headed for the barn.`, from: near(p) },
      }),
    })
  }
  const lit = night && clear(home) ? base : night ? worst(clear, (s) => -s.cover) : undefined
  if (lit) {
    topics.push({
      topic: 'aurora',
      weight: 1.5,
      lines: () => ({
        north: { speaker: 'pilotC', say: 'Anybody still up, look north. Lights are going pretty good tonight.', from: 'sky' },
        green: { speaker: 'pilotA', say: say`Northern lights are out over ${lit.name}. Green, all the way across.`, from: near(lit) },
        plug: home.temperatureC < 3 ? { speaker: 'marge', say: `${shortCall}, base. Stars are out and it's going to get cold. Hank says plug the engine in.`, from: 'base' } : undefined,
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
              out: { speaker: 'marge', say: say`${shortCall}, base. Flight Service says ${p} is getting worse. Keep an out, hon.`, from: 'base' },
            }
          : {
              lifting: { speaker: 'pilotA', say: say`It's lifting at ${p}. I can see the far side now.`, from: near(turning) },
              breaking: { speaker: 'pilotB', say: say`Looks like it's breaking up over ${p}. Couple more hours and it'll be fine.`, from: near(turning) },
              open: turning === mine
                ? { speaker: 'lloyd', say: say`Spruce Creek base, ${mine.name}. It's lifting up here. Tell your pilot the strip's open.`, from: at(mine) } : undefined,
            },
    })
  }

  // The rescues that come to mind, the closest, freshest and gravest first.
  const [mind, ...rest] = recall(memory, { minutes, how: 'radio', heard })
  if (mind)
    topics.push({
      topic: 'memory',
      weight: 1.5 * mind.score,
      lines: () => Object.fromEntries([mind, ...rest.filter((m) => m.score > mind.score * 0.8)].map((m): [string, Line] => {
        const role = homes[m.speaker]
        return [String(m.memory.at), { speaker: m.speaker, say: m.text, from: m.speaker === 'dahl' || !role ? 'base' : at(cast(places)[role]), once: m.key }]
      })),
    })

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
  return { speaker: line.speaker, ...said, from: line.from, key: topic.topic + ':' + id, ...(line.once ? { once: line.once } : {}) }
}
