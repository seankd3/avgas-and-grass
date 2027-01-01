import * as land from '../land'
import { altitude, approach, apron, bank, barren, clamp, noise, smooth } from '../land'
import { townGap } from '../clearings'
import { wayGap } from '../worldsim'

// Cover and species weights in [0,1]. The terrain already has a height
// lattice. Accept its samples so the worker never needs to resurvey a tile.
export type Ecology = {
  canopy: number
  /** Potential cover cut back for a flight path. Used only for ground colour. */
  clearing?: number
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
type Watershed = Omit<Ecology, 'high' | 'burn'> & { whiteSpruce: number; burnAge: number }
const { ecology: simulated } = land as typeof land & {
  ecology?: (x: number, z: number) => Watershed | undefined
}

/** Rise over run past which no tree keeps its hold. Coastal forest climbs slopes of 45 degrees. */
export const steepest = 1.12

/** No tree grows higher than this anywhere on the map, in metres. */
export const lastTree = 1150

/** The same bank, clearing and slope tests for planting and wind shelter. */
export function treeSite(x: number, z: number, y: number, surface: typeof altitude) {
  if (y < 2.4 || y > lastTree) return
  const shore = bank(x, z)
  if (shore < 8) return
  const dx = (y - surface(x + 6, z)) / 6
  const south = (y - surface(x, z + 6)) / 6
  const slope = Math.max(Math.abs(dx), Math.abs(south))
  if (slope > steepest) return
  return ecology(x, z, y, shore, slope, south)
}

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

export function ecology(
  x: number,
  z: number,
  y = altitude(x, z),
  shore = bank(x, z),
  slope = 0,
  south = 0,
): Ecology {
  const cleared = approach(x, z)
  const road = wayGap(x, z), town = townGap(x, z)
  const habitat = apron(x, z) < 12 || barren(x, z, road, town)
    ? 0
    : smooth(5, 12, shore) * smooth(1.2, 4, y) * (1 - smooth(0.7, steepest, slope))
  // Trees and brush are cut back a little from a road or a yard.
  const suitable = cleared ? 0 : habitat * smooth(1, 5, Math.min(road, town))
  const sim = simulated?.(x, z)
  if (sim) {
    const trees = sim.blackSpruce + sim.whiteSpruce + sim.birch + sim.aspen + sim.balsamPoplar
    const weight = trees > 0 ? 1 / trees : 0
    const brush = suitable / Math.max(1, sim.willow + sim.alder)
    const { canopy } = sim, high = exposure(y + 90 * (noise(x / 205 + 3, z / 173) - 0.5), z)
    return {
      canopy: canopy * suitable,
      clearing: cleared ? canopy * habitat : 0,
      high,
      burn: 1 - smooth(4, 40, sim.burnAge),
      blackSpruce: sim.blackSpruce * weight,
      birch: sim.birch * weight,
      aspen: sim.aspen * weight,
      balsamPoplar: sim.balsamPoplar * weight,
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
