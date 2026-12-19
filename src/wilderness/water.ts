import { altitude, tidalLake } from '../land'
import { smooth } from '../math'
import { freshwaterKind, signedInland } from '../worldsim'
import { baseline, type Season } from './seasons'

// Shared by streamed water vertices and physical contacts. -1 freezes,
// positive values track river stage, zero is open sea. Fade out in the delta.
export function tidalResponse(x: number, z: number) {
  return tidalLake(x, z) ? -1 : smooth(14000, 11000, z)
}

export function contact(x: number, z: number, season: Season = baseline, y = altitude(x, z)) {
  const { riverStageM, frozenLakes } = season
  let depth = y > 0 ? signedInland(x, z) : -y
  let lake = false
  if (riverStageM || frozenLakes) {
    const kind = y > 0 && freshwaterKind(x, z)
    if (kind) {
      lake = kind === 'lake'
      if (!lake) depth += riverStageM
    } else if (y <= Math.max(0, riverStageM)) {
      const response = tidalResponse(x, z)
      lake = response < 0
      depth = riverStageM * Math.max(0, response) - y
    }
  }
  const ice = frozenLakes && lake && depth > 0
  const top = y + Math.max(0, depth)
  // Preserve the surveyed slope across shallow tidal bars and the existing
  // five-centimetre inland contact tolerance. Ice carries the whole tyre.
  const height = y <= 0 && !riverStageM && !ice ? y : top
  const bed = ice || depth <= (y > 0 ? 0.05 : 0) ? top : top - depth
  return { height, bed, top, ice }
}
