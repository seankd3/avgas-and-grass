import { clamp, smooth } from '../land'
import type { Surface } from '../surface'

// Soft ground: how far a wheel or a foot sinks into snow, mud, sand and turf, and what a wheel pays
// for it. The marks (src/fx/tracks), the airplane and the walk all read the same sinkage.

/** Saved by index: add new surfaces at the end. */
export const surfaces = ['snow', 'dusting', 'gravel', 'sand', 'grass', 'soil', 'slush'] as const
export type Ground = (typeof surfaces)[number]
/** Marks that lie in the snow, and go with it. */
export const snowy = (on: Ground) => on === 'snow' || on === 'dusting' || on === 'slush'

/** Deepest mark drawn, m. */
export const deepest = 0.35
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
/** Fresh snow, and the old settled snow of the high country under its loose top. */
const powder = 2e5, firn = 1e7, looseTop = 0.06
/** Fresh snow packs to about three times its density under a wheel or a boot. */
const packs = 0.7
/** What the hardest crust carries, Pa: a man on foot, or an airplane on skis, but not one on wheels. */
const carries = 30_000

/** Old snow above the snow line, matching where the terrain draws it, m. */
export const snowfield = (height: number, snowlineShiftM: number) => 0.3 * smooth(855, 952, height - snowlineShiftM)
/** The same for a shader. */
export const snowfieldLib = /* glsl */ `
  float snowfield(float height, float shift){ return .3*smoothstep(855.,952.,height-shift); }
`

/** Snow on the ground, m: what fell lately, and the old snow under it. `flood` is how far water stands in it on lake ice, 0 to 1. */
export type Snow = { fresh: number; old: number; flood?: number } & Partial<Kind>
/** How the new snow has aged: crusted, wet, glazed with ice. Each 0 to 1. */
export type Kind = { crust: number; damp: number; glaze: number }
/** A rolling wheel, a flat ski or a foot, in metres. */
export type Contact = { width: number; radius: number } | { width: number; length: number }
type On = Pick<Surface, 'kind' | 'compaction' | 'moisture'> & { low?: number }

/** Bekker's sinkage in a layer whose resistance grows in line with depth. */
const sink = (load: number, contact: Contact, k: number) => 'radius' in contact
  ? (1.5 * load / (contact.width * k * Math.sqrt(2 * contact.radius))) ** (2 / 3)
  : load / (contact.width * contact.length * k)
/**
 * The most that snow and mud hold back a wheel, as a share of the load on it. A Cub pulls with close
 * to half its light weight at full throttle, so alone on tundra tyres it can creep out of anything.
 * Loaded to gross it stays where it is until the freight comes off or the ground ahead is trodden
 * down, and so does a light one on narrow tyres.
 */
export const bogged = (contact: Contact) => Math.min(0.44, 0.4 * Math.sqrt(0.33 / contact.width))
/** A wheel goes in nearly to its axle, where the leg and the belly take over. */
const axle = (depth: number, contact: Contact) => 'radius' in contact ? Math.min(0.7 * contact.radius, depth) : depth
/** Snow and mud take time to give, so a wheel that keeps its speed, m/s, rides higher and drags less. */
const hurried = (speed: number) => 1 + speed / 20
/** Work done packing a layer, for each metre rolled: the force that holds the wheel back, N. */
const packing = (contact: Contact, k: number, depth: number) => contact.width * k * depth * depth / 2

function soil(load: number, contact: Contact, on: On, speed = 0) {
  if (on.kind === 'ice' || on.kind === 'rock') return { depth: 0, drag: 0 }
  const [loose, packed, soaked] = stiffness[on.kind]
  // Low ground that never drains has next to no bottom, unless gravel has been packed into it. Sand only packs firmer when wet.
  const wet = clamp(on.moisture), low = soaked > 0 ? 35 * wet * (on.low ?? 0) * (1 - clamp(on.compaction)) ** 2 : 0
  const k = loose * (packed / loose) ** clamp(on.compaction) * hurried(speed) / (1 + soaked * wet * (1 + low))
  const depth = sink(load, contact, k)
  return { depth: axle(depth, contact), drag: packing(contact, k, depth) }
}

/** Flooded snow carries nothing. What stands in it goes down through as much as the water has soaked, m. */
const slush = (snow: Snow) => (snow.flood ?? 0) * Math.min(0.25, Math.max(snow.fresh, snow.old))

const area = (contact: Contact) => contact.width * ('radius' in contact ? 0.7 * contact.radius : contact.length)
/** Whether the crust carries a load. A drift has to be deep enough to have one. */
export const carried = (load: number, contact: Contact, snow: Snow) =>
  snow.fresh > 0.03 && load / area(contact) < carries * (snow.crust ?? 0)

function pack(load: number, contact: Contact, snow: Snow, speed = 0) {
  if (carried(load, contact, snow)) return { depth: 0.004, drag: 0, through: false }
  const layers = [
    // Wet snow is heavy and packs less than powder.
    { deep: Math.max(snow.fresh, Math.min(looseTop, snow.old)), k: powder * (1 + (snow.damp ?? 0)) * hurried(speed) },
    { deep: Math.max(0, snow.old - looseTop), k: firn },
  ]
  let depth = 0, drag = 0
  for (const { deep, k } of layers) {
    if (deep <= 0.004) continue
    const most = packs * deep, into = Math.min(most, sink(load, contact, k))
    depth += into
    // A thin layer is packed to the bottom, as hard as the tyre bears on it: a narrow one harder than a wide one.
    drag += contact.width * into * Math.max(k * into, load / area(contact)) / 2
    // Only a load that packs the snow right down reaches what lies below.
    if (into < most) return { depth: axle(depth, contact), drag, through: false }
  }
  return { depth: axle(depth, contact), drag, through: true }
}

/** Depth pressed by `load` newtons through the snow, or nothing on hard ground. */
export function press(load: number, contact: Contact, on: On, snow: Snow = bare, skid = 0) {
  if (!(load > 0)) return
  const lying = Math.max(snow.fresh, snow.old), over = pack(load, contact, snow)
  const depth = Math.min(deepest, Math.max(slush(snow), over.depth) + (over.through ? soil(load, contact, on).depth * (1 + 0.8 * clamp(skid)) : 0))
  const ground: Ground = (snow.flood ?? 0) > 0.3 && lying > 0.004 ? 'slush' : lying > 0.04 ? 'snow' : lying > 0.004 ? 'dusting'
    : on.kind === 'tundra' || on.kind === 'ice' || on.kind === 'rock' ? 'soil' : on.kind
  return depth < faintest ? undefined : { ground, depth }
}
const bare: Snow = { fresh: 0, old: 0 }

/** What a wheel is about to roll through: the snow, how soaked the soil is, and the snow already packed there, m. */
export type Going = Snow & Kind & {
  soak: number
  packed: number
  /** How low the ground lies, 0 to 1: a bog when it is soaked. */
  low: number
  /** An old rut in the soil under the wheel, m, and how hard its wall leans on the wheel along x and z, as a share of the load. */
  rut: number
  wallX: number
  wallZ: number
  /** How far a drift or a ploughed bank stands above the ground here, m. */
  rise: number
  /** How fast the slush has frozen to a wheel left standing in it, 0 to 1. */
  held?: number
}
export const firm = (): Going => ({ fresh: 0, old: 0, crust: 0, damp: 0, glaze: 0, soak: 0, packed: 0, low: 0, rut: 0, wallX: 0, wallZ: 0, rise: 0 })
/** Drying mud clings hardest. Dry it lets go, and running wet it slides off. */
export const sticky = (soak: number) => smooth(0.1, 0.35, soak) * (1 - 0.8 * smooth(0.5, 0.9, soak))

/**
 * How far a wheel sinks and what holds it back, N, beyond the same ground dry and bare: that much
 * is already in the surface's own rolling resistance. A wheel in its old track packs little more.
 */
export function wallow(load: number, contact: Contact, on: Pick<Surface, 'kind' | 'compaction'>, going: Going, speed = 0) {
  const lying = Math.max(going.fresh, going.old)
  if (!(load > 0) || (lying <= 0.004 && going.soak <= 0 && going.rut <= 0)) return { depth: 0, drag: 0 }
  const over = pack(load, contact, going, speed)
  let { depth, drag } = over
  if (depth > 0) {
    // A crust that breaks has to be broken all the way along, and wet snow clings.
    if (!over.through || lying > 0.03) drag *= 1 + 0.3 * going.crust
    drag += 0.06 * going.damp * load * smooth(0.01, 0.05, depth)
    drag *= 1 - 0.85 * clamp(going.packed / Math.min(depth, deepest))
  }
  if (over.through) {
    if (going.soak > 0) {
      const wet = soil(load, contact, { ...on, moisture: going.soak, low: going.low }, speed), dry = soil(load, contact, { ...on, moisture: 0 }, speed)
      const mud = Math.max(0, wet.depth - dry.depth)
      depth += mud
      drag += Math.max(0, wet.drag - dry.drag) + 0.02 * load * sticky(going.soak) * smooth(0.002, 0.02, mud)
    }
    // It drops into an old rut, frozen or not.
    depth = Math.max(depth, going.rut)
  }
  // Slush closes behind the wheel and has to be pushed all the way, old track or not.
  const wet = slush(going)
  depth = Math.max(depth, wet)
  drag += load * (0.9 * wet + 0.3 * (going.held ?? 0))
  return { depth, drag: Math.min(drag, bogged(contact) * load) }
}
/**
 * The share of a tyre's grip that is left. Snow is slicker than the ground under it, glazed snow
 * much more so. The first rain greases bare soil, and a hard-packed strip least. On `lake` ice it is
 * the other way round: snow is something to hold on to.
 */
export const snowGrip = (going: Snow & { soak?: number }, compaction = 1, lake = false) => {
  const cover = smooth(0, 0.05, Math.max(going.fresh, going.old))
  if (lake) return 1 + cover * (2 - 1.5 * (going.glaze ?? 0))
  return (1 - cover * (0.45 + 0.35 * (going.glaze ?? 0))) * (1 - (1 - cover) * 0.4 * (1 - 0.8 * clamp(compaction)) * smooth(0, 0.25, going.soak ?? 0))
}

/**
 * How much of a walker's pace is left where a boot goes in. Snow has to be waded and lifted out of,
 * and mud holds on harder still. A trodden path is nearly firm.
 */
export type Tread = ReturnType<typeof trudge>
export function trudge(kg: number, contact: Contact, on: On, going: Going) {
  const load = kg * 9.81, over = pack(load, contact, going)
  const fresh = over.depth * (1 - 0.85 * clamp(going.packed / Math.max(faintest, Math.min(over.depth, deepest))))
  const mud = over.through && going.soak > 0
    ? Math.max(0, soil(load, contact, { ...on, moisture: going.soak, low: going.low }).depth - soil(load, contact, { ...on, moisture: 0 }).depth) : 0
  const wet = slush(going)
  return { depth: Math.max(over.depth + mud, wet), on: wet > 0.02 ? 'mud' as const : over.depth > 0.012 ? 'snow' as const : mud > 0.003 ? 'mud' as const : undefined, pace: 1 - Math.min(0.5, 4.5 * fresh + 14 * mud + 1.2 * wet) }
}
