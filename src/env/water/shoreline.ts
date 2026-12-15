import { region, signedInland } from '../../worldsim'
import { cells, row } from '../patch'

export function hasRaisedFreshwater(x: number, z: number, size: number, spacing: number) {
  return !!region && spacing <= 32 && region.hasFreshwater(x, z, size, spacing <= 8 ? 0 : 14)
}

export function raisedFreshwaterDepth(x: number, z: number, spacing: number) {
  const depth = signedInland(x, z)
  // Suppress sub-pixel runoff as the terrain grid coarsens. A lone
  // wet vertex on a distant LOD otherwise flashes like a wide lake.
  return spacing <= 8 || depth > 1.4 ? depth : -2
}

// Use the same signed bed and raised freshwater classification as channelGeometry.
// Skirts often cross sea level on entirely dry tiles, and bank alone misses grading near airfields.
export function mixedShore(position: ArrayLike<number>, size: number) {
  if (size < 128) return false
  const wet = position[1] <= 0
  for (let i = 1; i < row * row; i++)
    if ((position[i * 3 + 1] <= 0) !== wet) return true
  if (wet) return false
  const spacing = size / cells
  if (!hasRaisedFreshwater(position[0], position[2], size, spacing)) return false
  const fresh = raisedFreshwaterDepth(position[0], position[2], spacing) > 0
  for (let i = 1; i < row * row; i++)
    if ((raisedFreshwaterDepth(position[i * 3], position[i * 3 + 2], spacing) > 0) !== fresh) return true
  return false
}

// Cell pitch is size/16. Bound its apparent width by extending the normal
// split range, with a single extra level at the narrow meltwater forks.
export const shoreRange = 1.7

export function refineShore(size: number, distance: number, height: number, split: boolean, fork: boolean) {
  const range = fork && size === 128 ? 1250 : size * shoreRange
  return size >= 128 && Math.max(distance, height * .5) < range * (split ? 1.14 : 1)
}
