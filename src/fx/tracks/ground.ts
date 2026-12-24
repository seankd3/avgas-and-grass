import { clamp, smooth } from '../../land'
import type { Surface } from '../../surface'
import type { Species } from '../../wildlife/behavior'

/** Saved by index: add new surfaces at the end. */
export const surfaces = ['snow', 'dusting', 'gravel', 'sand', 'grass', 'soil'] as const
export type Ground = (typeof surfaces)[number]

/**
 * How each surface shows a mark. `rim` is the share of the depth pushed up
 * beside it, `tone` how much darker the packed ground is, and `wear` how
 * quickly rain and wind take it away.
 */
export const looks: Record<Ground, { rim: number; tone: number; wear: number }> = {
  snow: { rim: 0.22, tone: 0, wear: 0 },
  dusting: { rim: 0.1, tone: 0.32, wear: 0 },
  gravel: { rim: 0.28, tone: 0.2, wear: 0.7 },
  sand: { rim: 0.34, tone: 0.2, wear: 2 },
  grass: { rim: 0.05, tone: 0.26, wear: 0.6 },
  soil: { rim: 0.3, tone: 0.38, wear: 0.8 },
}

/** Deepest mark drawn, in metres. The wheels still stand on the ground itself. */
export const deepest = 0.08
/** Shallower than this the ground has not taken the mark at all. */
export const faintest = 0.0008

// Pressure needed per metre of sinkage, N/m³: loose, packed, and how much
// softer it is when soaked. Order of magnitude from Bekker sinkage tests.
const stiffness = {
  gravel: [5e6, 3e8, 1],
  sand: [3e6, 6e7, -0.6],
  grass: [1.2e7, 8e7, 3],
  tundra: [8e6, 5e7, 3],
} as const
const powder = 3e5
/** Fresh snow packs to about three times its density under a wheel or a boot. */
const packs = 0.7

/** Old snow above the snow line, matching where the terrain draws it, m. */
export const snowfield = (height: number, snowlineShiftM: number) => 0.3 * smooth(855, 952, height - snowlineShiftM)

/** A rolling wheel, a flat ski or a foot, in metres. */
export type Contact = { width: number; radius: number } | { width: number; length: number }

/** Depth pressed by `load` newtons under `snow` metres of lying snow, or nothing on hard ground. */
export function press(load: number, contact: Contact, on: Pick<Surface, 'kind' | 'compaction' | 'moisture'>, snow = 0, skid = 0) {
  if (!(load > 0)) return
  const sink = (k: number) => 'radius' in contact
    // Bekker's rigid wheel in soil whose resistance grows in line with depth.
    ? Math.min(contact.radius / 2, (1.5 * load / (contact.width * k * Math.sqrt(2 * contact.radius))) ** (2 / 3))
    : load / (contact.width * contact.length * k)
  let depth = 0
  if (on.kind !== 'ice' && on.kind !== 'rock') {
    const [loose, packed, soaked] = stiffness[on.kind]
    const k = loose * (packed / loose) ** clamp(on.compaction)
    depth = sink(k / (1 + soaked * clamp(on.moisture))) * (1 + 0.8 * clamp(skid))
  }
  let ground: Ground = on.kind === 'tundra' || on.kind === 'ice' || on.kind === 'rock' ? 'soil' : on.kind
  if (snow > 0.004) {
    ground = snow > 0.04 ? 'snow' : 'dusting'
    const into = Math.min(packs * snow, sink(powder))
    // Only a load that packs the snow right down reaches the ground below.
    depth = into < packs * snow ? into : into + depth
  }
  depth = Math.min(deepest, depth)
  return depth < faintest ? undefined : { ground, depth }
}

// Print length and width, m, and the whole animal's weight, kg. Two feet share it.
type Foot = { length: number; width: number; kg: number; boot?: boolean }
const feet = {
  // 75 kg of pilot in winter clothes and boots.
  pilot: { length: 0.3, width: 0.11, kg: 84, boot: true },
  dog: { length: 0.075, width: 0.06, kg: 28 },
  bear: { length: 0.24, width: 0.15, kg: 250 },
  moose: { length: 0.15, width: 0.12, kg: 450 },
  caribou: { length: 0.1, width: 0.11, kg: 130 },
  sheep: { length: 0.08, width: 0.06, kg: 80 },
  fox: { length: 0.05, width: 0.04, kg: 5 },
} satisfies Record<Exclude<Species, 'eagle' | 'raven'> | 'pilot' | 'dog', Foot>
export type Walker = keyof typeof feet
export const foot = (who: Walker): Foot => feet[who]
