import { DataUtils } from 'three'
import { coverWidth as size, surveyWidth, type Region } from '../worldsim'

/** Heights every 20 m, as half floats. They keep half a metre up to 1,024 m and one metre above that. */
export function landShadeHeights({ head }: Region) {
  const heights = new Uint16Array(size * size)
  for (let z = 0, i = 0; z < size; z++)
    for (let x = 0; x < size; x++, i++) heights[i] = DataUtils.toHalfFloat(head[2 * (z * surveyWidth + x)] * 0.1)
  return heights
}
