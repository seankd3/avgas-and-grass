import { altitude, clamp, ecology } from '../land'
import { freshwaterKind } from '../worldsim'
import type { Ground } from './soundscape'

/** What lives at (x, z), for the soundscape. Undefined out at sea. */
export function country(x: number, z: number): Ground | undefined {
  const y = altitude(x, z)
  if (!(y > 0)) return
  const e = ecology(x, z)
  return {
    y,
    trees: e ? e.canopy : 0.3,
    brush: e ? clamp(e.willow + e.alder + e.dwarfBirch) : 0.2,
    wet: e ? Math.max(e.wetness, e.moisture * 0.6) : 0.2,
    lake: freshwaterKind(x, z) === 'lake',
  }
}
