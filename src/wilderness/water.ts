import { altitude } from '../land'
import { freshwaterKind, signedInland } from '../worldsim'
import { baseline, type Season } from './seasons'

export function contact(x: number, z: number, season: Season = baseline, y = altitude(x, z)) {
  const { riverStageM, frozenLakes } = season
  let depth = y > 0 ? signedInland(x, z) : -y
  let lake = false
  // Rivers rise and fall with the season and lakes freeze. The sea does neither.
  if ((riverStageM || frozenLakes) && y > 0) {
    const kind = freshwaterKind(x, z)
    lake = kind === 'lake'
    if (kind === 'stream') depth += riverStageM
  }
  const ice = frozenLakes && lake && depth > 0
  const top = y + Math.max(0, depth)
  // Preserve the surveyed slope across shallow tidal bars and the existing
  // five-centimetre inland contact tolerance. Ice carries the whole tyre.
  const height = y <= 0 ? y : top
  const bed = ice || depth <= (y > 0 ? 0.05 : 0) ? top : top - depth
  return { height, bed, top, ice }
}
