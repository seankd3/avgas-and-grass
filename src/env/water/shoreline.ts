import { row } from '../patch'

// Use the same signed bed as channelGeometry. Skirts often cross sea level
// on entirely dry tiles, and bank alone misses grading near airfields.
export function mixedShore(position: ArrayLike<number>, size: number) {
  if (size < 128) return false
  const wet = position[1] <= 0
  for (let i = 1; i < row * row; i++)
    if ((position[i * 3 + 1] <= 0) !== wet) return true
  return false
}

// Cell pitch is size/16. Bound its apparent width by extending the normal
// split range, with a single extra level at the narrow meltwater forks.
export const shoreRange = 1.7

export function refineShore(size: number, distance: number, height: number, split: boolean, fork: boolean) {
  const range = fork && size === 128 ? 1250 : size * shoreRange
  return size >= 128 && Math.max(distance, height * .5) < range * (split ? 1.14 : 1)
}
