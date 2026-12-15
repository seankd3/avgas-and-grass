// Background traffic on the radio between calls: area weather, other pilots' position reports,
// lodges and camps ordering things from the base. Generated from the places in the world.
import type { Observe } from '../weather/fronts'
import { callsign, shortCall, type SpeakerId } from './cast'
import { clockText, hour, number } from './clock'
import type { Memory } from './model'
import type { Place } from './places'
import { int, pick, type Rng } from './rng'
import type { From } from './scenarios'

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
  once?: string // heard only once per career session
}

export const phonetic = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'Kilo', 'Lima', 'Mike', 'November',
  'Papa', 'Romeo', 'Sierra', 'Tango', 'Victor', 'Whiskey', 'X-ray', 'Yankee', 'Zulu']
export const digit = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Niner']
export const types = ['Beaver', 'Cessna', 'P-A eighteen', 'Two-oh-six', 'Helio', 'Maule', 'Otter']
function tail(r: Rng) {
  return digit[int(r, 1, 9)] + ' ' + digit[int(r, 0, 9)] + ' ' + digit[int(r, 0, 9)] + ' ' + pick(r, phonetic)
}
const spell = (n: number | string) => String(n).split('').map((d) => digit[Number(d)].toLowerCase()).join(' ')
export const directions = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']

export function weatherReport(place: Place, minutes: number, observe: Observe) {
  const w = observe(place, minutes), next = observe(place, minutes + 60)
  const wind = Math.round(Math.hypot(w.windX, w.windZ) * 1.944)
  const dir = Math.round(Math.atan2(-w.windX, w.windZ) * 18 / Math.PI + 36) % 36 || 36
  const temp = Math.round(w.temperatureC)
  const precip = w.rain && w.snow ? 'Rain and snow' : w.snow ? 'Snow' : w.rain ? 'Rain' : 'Dry'
  const visibility = (meters: number) => 'Visibility ' + spell(Math.round(meters)) + ' meters.'
  return (
    `${place.name} weather, ${spell(clockText(minutes))} local. ` +
    (wind < 1 ? 'Wind calm. ' : `Wind ${spell(String(dir).padStart(2, '0'))} zero at ${number(wind)}. `) +
    `${visibility(w.visibilityM)} Ceiling ${spell(Math.round(w.ceilingM * 3.281))} feet. ${precip}. ` +
    `Temperature ${temp < 0 ? 'minus ' : ''}${number(Math.abs(temp))}. Altimeter ${spell(Math.round(w.altimeterInHg * 100))}. ` +
    `In one hour, ${w.trend}. ${visibility(next.visibilityM)}`
  )
}

export function chatter(r: Rng, places: readonly Place[], minutes: number, observe: Observe, memory: readonly Memory[], squawk: boolean, heard: ReadonlySet<string> = new Set()): Chatter {
  const base = places.find((p) => p.home) ?? places[0]
  const others = places.filter((p) => !p.home)
  const lodge = places.find((p) => p.type === 'lodge')
  const pass = places.find((p) => /\bpass\b/i.test(p.name))
  const mine = places.find((p) => p.type === 'mine')
  const any = others.length ? pick(r, others) : base
  const h = hour(minutes)
  const saved = memory.filter((m) => m.saved && m.kind !== 'story' && minutes - m.at > 600 && minutes - m.at < 4 * 1440 && !heard.has('memory-' + m.at))
  const options: [() => Chatter, number][] = [
    [() => ({ speaker: 'fss', text: weatherReport(pick(r, places), minutes, observe), from: 'sky' }), 3],
    [
      () => {
        const t = pick(r, types),
          p = any
        const what = pick(r, [
          `${number(int(r, 3, 12))} miles ${pick(r, directions)}, inbound for landing, ${p.name}.`,
          `departing ${p.name}, ${pick(r, directions)}bound.`,
          `on the ground at ${p.name}, clear of the strip.`,
          `over the river at ${number(int(r, 1, 3))} thousand five hundred, ${pick(r, directions)}bound, ${p.name}.`,
        ])
        return { speaker: pick(r, ['pilotA', 'pilotB', 'pilotC'] as const), text: `${p.name} traffic, ${t} ${tail(r)}, ${what}`, from: { x: p.x + 800, z: p.z } }
      },
      4,
    ],
    [
      () => ({
        speaker: pick(r, ['pilotA', 'pilotC'] as const),
        text: pick(r, [
          ...(pass && observe(pass, minutes).trend === 'deteriorating'
            ? ['Anybody been through the pass in the last hour? ... Yeah, I turned around at the glacier. It is going down fast.'] : []),
          "Spruce Creek traffic, if anybody's headed to the Bench, Lloyd says the strip's soft on the north end.",
          'Watch it around the bluff, got some moderate chop down low.',
          "There's a cow and calf moose on the strip at " + any.name + '. Go around if you see them.',
        ]),
        from: { x: any.x, z: any.z + 600 },
      }),
      2,
    ],
    [
      () => ({
        speaker: 'bev',
        text: `Spruce Creek base, ${lodge?.name ?? 'Kettle River Lodge'}. Marge, next time your pilot comes our way we need two cases of white gas, a box of twelve-gauge, and the mail if there is any.`,
        from: lodge ? { x: lodge.x, z: lodge.z } : 'sky',
      }),
      lodge ? 1.5 : 0.5,
    ],
    [
      () => ({
        speaker: 'marge',
        text: pick(r, [
          `${shortCall}, Spruce Creek. Hank says the coffee's on, if you're passing by.`,
          `${shortCall}, base. Just a radio check. You're loud and clear here.`,
          `${shortCall}, base. Bank called again. I told them you were flying.`,
        ]),
        from: 'base',
      }),
      1,
    ],
  ]
  if (mine)
    options.push([
      () => ({ speaker: 'lloyd', text: `Spruce Creek base, ${mine.name}. Lloyd here. Tell Walt the D-eight parts didn't come on the last load. Can somebody check the freight shed?`, from: { x: mine.x, z: mine.z } }),
      1,
    ])
  if (squawk) options.push([() => ({ speaker: 'hank', text: `${shortCall}, this is Hank at the shop. Come see me about that squawk when you get in. I don't like the sound of it.`, from: 'base' }), 2])
  if (h > 21 || h < 6) options.push([() => ({ speaker: 'marge', text: `${callsign}, Spruce Creek. I'm going to bed. Radio's on if you need me.`, from: 'base' }), 1])
  for (const m of saved)
    options.push([
      () => ({
        speaker: m.scenario === 'pass-antibiotics' ? 'agnes' : m.scenario === 'fish-camp-medevac' ? 'joe' : 'marge',
        text:
          m.scenario === 'pass-antibiotics'
            ? 'Spruce Creek, Agnes at the clinic. Just so you know, the Evan boy is home and running around. Tell your pilot we said thank you.'
            : m.scenario === 'fish-camp-medevac'
              ? "Spruce Creek, Joe Nicolai. Ada's hand is healing up good. There's a box of smoked fish coming down for that pilot."
              : `${shortCall}, base. People are still talking about what you did. Nice to hear for once.`,
        from: 'base',
        once: 'memory-' + m.at,
      }),
      3,
    ])
  const total = options.reduce((s, [, w]) => s + w, 0)
  let x = r() * total
  for (const [make, weight] of options) if ((x -= weight) < 0) return make()
  return options[0][0]()
}
