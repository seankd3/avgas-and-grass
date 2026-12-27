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
  const limit = 310 + noise(x / 205 + 3, z / 173) * 115
  const high = smooth(limit - 135, limit, y)
  const cleared = approach(x, z)
  const habitat = apron(x, z) < 12 || barren(x, z)
    ? 0
    : smooth(5, 12, shore) * smooth(1.2, 4, y) * (1 - smooth(0.7, steepest, slope))
  // Trees and brush are cut back a little from a road or a yard.
  const suitable = cleared ? 0 : habitat * smooth(1, 5, Math.min(wayGap(x, z), townGap(x, z)))
  const sim = simulated?.(x, z)
  if (sim) {
    const trees = sim.blackSpruce + sim.whiteSpruce + sim.birch + sim.aspen + sim.balsamPoplar
    const weight = trees > 0 ? 1 / trees : 0
    const brush = suitable / Math.max(1, sim.willow + sim.alder)
    // Wind and snow end the forest before the cold alone would.
    const canopy = sim.canopy * (1 - smooth(440, 590, y + 90 * (noise(x / 205 + 3, z / 173) - 0.5)))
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
