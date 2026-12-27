// What a pilot would tell you about the snow and mud on a strip. It is read from the same going the
// wheels roll through (src/sim/soft.ts), so what the radio and the load sheet say is what you land in.
import { tires } from '../sim/gear'
import { sticky, wallow, type Going } from '../sim/soft'
import { sampleSurface, type Surface } from '../surface'
import { cub } from './loadsheet'
import { toward, type Place } from './places'

/** A look at the strip: how far along it, -1 to 1, the going there, and the ground under that. */
export interface Spot {
  along: number
  going: Going
  on: Pick<Surface, 'kind' | 'compaction'>
}
export type State = 'boggy' | 'sticky' | 'soaked' | 'drifted' | 'crust' | 'wet' | 'deep' | 'settled' | 'glazed' | 'scoured' | 'ruts' | 'dusted' | 'firm'
export interface Ground {
  state: State
  /** The end it is confined to, when the rest of the strip is better. */
  end?: string
  /** The share of the load on a wheel that holds it back in the worst of it. */
  held: number
}

/** How each is said, on the radio and on the load sheet. */
export const words: Record<State, string> = {
  boggy: 'Boggy', sticky: 'Wet and sticky', soaked: 'Soaked and soft', drifted: 'Drifted deep', crust: 'Breakable crust', wet: 'Wet heavy snow',
  deep: 'Deep loose snow', settled: 'Old soft snow', glazed: 'Glazed over', scoured: 'Blown bare and hard', ruts: 'Ruts set hard', dusted: 'Thin snow', firm: 'Firm',
}
export const phrase = ({ state, end }: Ground) => words[state] + (end ? ` on the ${end} end` : '')
/** Against this much a loaded Cub at full throttle barely moves. Against `drags` it only takes longer, and `muddy` is just felt. */
export const stuck = 0.25, drags = 0.08
const muddy = 0.02

const looks = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1]
/** Look down the middle of the strip, where the wheels go, and a few metres to each side for ruts. */
export const survey = (p: Place, at: (x: number, z: number, reach?: number) => Going): Spot[] => looks.map((along) => {
  const d = along * (p.length / 2 - 5), x = p.x - d * Math.sin(p.heading), z = p.z + d * Math.cos(p.heading)
  return { along, going: at(x, z, 4), on: sampleSurface(x, z) }
})

const lying = (s: Spot) => Math.max(s.going.fresh, s.going.old)
/** Mud holds the wheel here, not the snow on it. */
const mud = (s: Spot) => lying(s) <= 0.03 && s.going.soak > 0.1
/** What the spots that hold a wheel hardest have in common. */
function trouble(worst: readonly Spot[], all: readonly Spot[]): State {
  const s = worst.reduce((a, b) => (lying(b) > lying(a) ? b : a)), { fresh, old, crust, damp, soak } = s.going
  if (mud(s)) {
    if (worst.length < all.length && worst.every((w) => w.going.low > 0.4)) return 'boggy'
    return sticky(soak) > 0.5 ? 'sticky' : 'soaked'
  }
  if (old >= fresh) return 'settled'
  if (fresh > 0.1 && fresh > 1.5 * Math.min(...all.map(lying))) return 'drifted'
  return crust > 0.4 ? 'crust' : damp > 0.4 ? 'wet' : 'deep'
}

/** The one thing worth saying about a strip: whatever holds a wheel hardest, or else what it slides or bounces on. */
export function describe(p: Pick<Place, 'heading'>, spots: readonly Spot[], grossKg = cub.maxGrossKg): Ground {
  const load = (grossKg * 9.81) / 2
  const pull = spots.map((s) => wallow(load, tires.Tundra, s.on, s.going).drag / load)
  const held = Math.max(0, ...pull)
  const say = (state: State, where: readonly Spot[]): Ground => {
    const side = where.length === spots.length ? 0 : where.every((s) => s.along > 0) ? 1 : where.every((s) => s.along < 0) ? -1 : 0
    return { state, held, ...(side ? { end: toward(-side * Math.sin(p.heading), side * Math.cos(p.heading)) } : {}) }
  }
  const worst = spots.filter((_, i) => pull[i] > 0.7 * held)
  if (held >= drags || (held >= muddy && worst.every(mud))) return say(trouble(worst, spots), worst)
  const rutted = spots.filter((s) => s.going.soak < 0.05 && s.going.rut > 0.02 && lying(s) <= 0.03)
  if (rutted.length) return say('ruts', rutted)
  const white = spots.filter((s) => lying(s) > 0.01)
  if (!white.length) return say('firm', spots)
  if (white.length * 2 < spots.length) return say('scoured', spots)
  return say(white.some((s) => s.going.glaze > 0.3) ? 'glazed' : 'dusted', spots)
}

/** What to do about it, or nothing when wheels will be fine. */
export function advice({ state, held }: Ground) {
  if (held >= stuck) return state === 'boggy' || state === 'sticky' || state === 'soaked' ? 'Go in light, or wait for it to dry.' : 'Skis, or go in light.'
  if (held >= drags) return 'Keep some power on and keep it rolling.'
  if (state === 'glazed') return "Don't count on the brakes."
  if (state === 'ruts') return 'Stay out of the old tracks.'
}
