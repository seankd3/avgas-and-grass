import * as land from '../land'
import { altitude, approachGap, apron, bank, barren, clamp, noise, smooth } from '../land'
import { townGap } from '../clearings'
import { wayGap } from '../worldsim'

// Cover and species weights in [0,1]. The terrain already has a height
// lattice. Accept its samples so the worker never needs to resurvey a tile.
export type Ecology = {
  canopy: number
  /** Potential cover cut back for a flight path. Used only for ground colour. */
  clearing?: number
  /** How tall trees stand against a grown wood, 0 to 1. They come back first at the edge of a clearing. */
  grown: number
  burn: number
  high: number
  blackSpruce: number
  birch: number
  aspen: number
  balsamPoplar: number
  willow: number
  alder: number
}

// A baked watershed supplies absolute species densities. Convert tree
// densities to conditional weights once here. White spruce takes the rest.
type Watershed = Omit<Ecology, 'high' | 'burn' | 'grown'> & { whiteSpruce: number; burnAge: number; permafrost: number }
const { ecology: simulated } = land as typeof land & {
  ecology?: (x: number, z: number) => Watershed | undefined
}

/** Rise over run past which no tree keeps its hold. Coastal forest climbs slopes of 45 degrees. */
export const steepest = 1.12

/** No tree grows higher than this anywhere on the map, in metres. */
export const lastTree = 1150
// Where the simulated forest gives out, by how far south a place lies: below these heights
// stand 98 of 100 trees. tests/treeline.test.ts measures it on the land that ships.
const lines = [[-145e3, 600], [-115e3, 735], [-92e3, 810], [-50e3, 900], [-17e3, 990]] as const
/** Height of the last trees at a place, in metres. The higher towards it, the more stunted they stand. */
export function timberline(z: number) {
  let k = 1
  while (k < lines.length - 1 && z > lines[k][0]) k++
  const [a, low] = lines[k - 1], [b, high] = lines[k]
  return low + (high - low) * clamp((z - a) / (b - a))
}
/** How far a place is up towards its last trees: 0 in the valleys, 1 where they end. */
export const exposure = (y: number, z: number) => smooth(0.66, 1, y / timberline(z))

/** No plant grows higher than this anywhere on the map, in metres. */
export const lastSoil = 1500
/**
 * Whether the ground is too bare for plants, as the simulation left it. The
 * ground shader goes by the same share of scree. Where nothing was simulated,
 * `guess` is the height at which soil gives out.
 */
export const soilless = (y: number, scree: number | undefined, guess: number) => scree === undefined ? y > guess : y > lastSoil || scree > 0.62

// A smooth field whose values fall evenly between 0 and 1, so a share of `s` covers the part below `s`.
// Turned off the grid of the map, or its edges would line up with the compass.
function patches(x: number, z: number, size: number) {
  const u = (0.8 * x + 0.6 * z) / size, v = (0.8 * z - 0.6 * x) / size
  return smooth(0.2, 0.8, 0.62 * noise(u, v) + 0.38 * noise(2.7 * u + 9, 2.7 * v - 31))
}
/** How far a place lies inside patches that cover `share` of the land, 0 to 1, with an edge `soft` wide. */
const within = (share: number, at: number, soft: number) => smooth(-soft, soft, share * (1 + 2 * soft) - soft - at)

// The simulation knows what share of a hillside is hardwood, not where each kind stands. Birch
// follows a fire and aspen spreads from its roots, so both hold whole patches, more on the sunny
// side, and leave the spruce between them nearly pure.
function stands<S extends Watershed>(sim: S | undefined, x: number, z: number, south: number): S | undefined {
  if (!sim) return
  const leaf = sim.birch + sim.aspen + sim.balsamPoplar, spruce = sim.blackSpruce + sim.whiteSpruce
  if (leaf <= 0 || spruce <= 0) return sim
  const share = leaf / (leaf + spruce)
  // A fifth more, for what the edges lose.
  const patch = within(1.2 * share, patches(x, z, 230) - 0.22 * clamp(south, -0.6, 0.6) * smooth(0, 0.1, share), 0.09)
  const here = 0.003 * Math.min(1, 12 * share) + 0.94 * patch
  const more = here / share, less = (1 - here) / (1 - share)
  return {
    ...sim, birch: sim.birch * more, aspen: sim.aspen * more, balsamPoplar: sim.balsamPoplar * more,
    blackSpruce: sim.blackSpruce * less, whiteSpruce: sim.whiteSpruce * less,
  }
}

/** How far the leaves of a stand have turned, 0 still green to 1 deep gold. Trees from one root turn together. */
export const turning = (x: number, z: number) => patches(x - 777, z + 550, 95)

/**
 * The chance that a tree stands where there is room for one. Open woods are clumps with glades
 * between them, not trees spread evenly, and the glades are where stones, bare rock and late snow lie.
 */
export function stocking(x: number, z: number, y: number, slope: number, canopy: number) {
  if (canopy <= 0) return 0
  const stones = simulated?.(x, z)?.scree ?? 0, open = 1 - smooth(0.25, 0.6, canopy)
  const held = canopy * (1 - smooth(0.1, 0.4, stones)) * (1 - open * smooth(0.5, 0.85, slope)) *
    (1 - 0.65 * open * smooth(0.8, 1, y / timberline(z)))
  // A thin scatter in the survey is a rare clump on the ground, never lone trees.
  return within(held * smooth(0.03, 0.15, held), patches(x + 311, z - 97, 62), 0.16)
}

const island = 24
/**
 * Where a tree stands that has room at a point. The last ones below the summits root from each
 * other's boughs, so they draw together into low islands. No island crosses a multiple of 192 m.
 */
export function huddle(x: number, z: number, y: number) {
  const pull = 0.8 * smooth(0.35, 0.8, exposure(y, z))
  if (!pull) return [x, z] as const
  const i = Math.floor(x / island), j = Math.floor(z / island)
  const u = (i + 0.2 + 0.6 * noise(i * 7 + 3, j * 5)) * island, v = (j + 0.2 + 0.6 * noise(i * 5, j * 7 + 3)) * island
  return [x + (u - x) * pull, z + (v - z) * pull] as const
}

export function ecology(
  x: number,
  z: number,
  y = altitude(x, z),
  shore = bank(x, z),
  slope = 0,
  south = 0,
): Ecology {
  const gap = approachGap(x, z), cleared = gap < 0
  // A belt of saplings, broad in some places and thin in others, steps up to the old trees.
  const grown = gap < 45 ? 0.15 + 0.85 * smooth(-3, 9 + 30 * noise(x / 33 + 5, z / 37), gap) : 1
  const habitat = apron(x, z) < 12 || barren(x, z)
    ? 0
    : smooth(5, 12, shore) * smooth(1.2, 4, y) * (1 - smooth(0.7, steepest, slope))
  // Trees and brush are cut back a little from a road or a yard.
  const suitable = cleared ? 0 : habitat * smooth(1, 5, Math.min(wayGap(x, z), townGap(x, z)))
  const sim = stands(simulated?.(x, z), x, z, south)
  if (sim) {
    const trees = sim.blackSpruce + sim.whiteSpruce + sim.birch + sim.aspen + sim.balsamPoplar
    const weight = trees > 0 ? 1 / trees : 0
    const brush = suitable / Math.max(1, sim.willow + sim.alder)
    const { canopy } = sim, high = exposure(y + 90 * (noise(x / 205 + 3, z / 173) - 0.5), z)
    // Birch seeds itself into open soil sooner than anything else that grows here.
    const pioneers = 0.62 * (1 - grown) * (1 - high) * (1 - sim.permafrost)
    return {
      canopy: canopy * suitable,
      clearing: cleared ? canopy * habitat : 0,
      grown,
      high,
      // No fire has been through since the ground was cleared.
      burn: grown * (1 - smooth(4, 40, sim.burnAge)),
      blackSpruce: sim.blackSpruce * weight * (1 - pioneers),
      birch: sim.birch * weight * (1 - pioneers) + pioneers,
      aspen: sim.aspen * weight * (1 - pioneers),
      balsamPoplar: sim.balsamPoplar * weight * (1 - pioneers),
      willow: sim.willow * brush,
      alder: sim.alder * brush,
    }
  }
  const limit = 310 + noise(x / 205 + 3, z / 173) * 115
  const high = smooth(limit - 135, limit, y)
  const potential = habitat * (1 - high) * (1 - smooth(10300, 15500, x) * smooth(1200, 6800, z))
  const cover = cleared ? 0 : potential
  const patch = noise(x / 57, z / 44)
  const bench = 1 - smooth(55, 143, shore)
  const sun = clamp(0.5 + 1.6 * south)
  const peat =
    (1 - smooth(0.14, 0.37, noise(x / 138, z / 138) + 0.21 * (patch - 0.5))) *
    (1 - smooth(0.09, 0.28, slope)) *
    (1 - bench)
  const burn =
    smooth(0.76, 0.85, noise(x / 176 - 19, z / 215 + 6) * 0.77 + patch * 0.23) * (1 - bench)
  const canopy =
    potential * (1 - peat) * (1 - 0.77 * burn) * (0.56 + 0.44 * smooth(0.05, 0.61, patch + bench * 0.3))
  // Aspen favours warm slopes. Poplar replaces birch on the lower benches.
  const gold =
    (0.04 + 0.82 * smooth(0.52, 0.85, noise(x / 84, z / 86) + 0.22 * (sun - 0.5) + 0.14 * bench)) *
    (1 - high) *
    (1 - burn)
  const aspen = gold * (1 - bench) * sun
  const balsamPoplar = gold * bench
  const thicket = cover * (1 - smooth(25, 68, shore + patch * 18))
  const willow = thicket * (1 - smooth(15, 36, shore))
  return {
    canopy: cleared ? 0 : canopy,
    clearing: cleared ? canopy : 0,
    grown,
    high,
    burn,
    aspen,
    balsamPoplar,
    birch: gold * (1 - bench) * (1 - sun),
    blackSpruce: (1 - gold) * clamp(0.49 + peat + high - 0.43 * sun - 0.23 * bench),
    willow,
    alder: thicket - willow,
  }
}

export function hardwoods(e: Ecology) {
  return e.birch + e.aspen + e.balsamPoplar
}
