import { DataUtils } from 'three'
import { blend } from '../land'
import { coverWidth as size, surveyWidth, type Region } from '../worldsim'

/** Heights every 20 m, as half floats. They keep half a metre up to 1,024 m and one metre above that. */
export function landShadeHeights({ head }: Region) {
  const heights = new Uint16Array(size * size)
  for (let z = 0, i = 0; z < size; z++)
    for (let x = 0; x < size; x++, i++) heights[i] = DataUtils.toHalfFloat(head[2 * (z * surveyWidth + x)] * 0.1)
  return heights
}

// The same 20 m survey samples as landShadeHeights, without half-float rounding.
export function weatherHeight(head: Uint16Array, x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z), a = 2 * (j * surveyWidth + i), b = a + 2 * surveyWidth
  if (i === x) return .1 * (j === z ? head[a] : blend(head[a], head[b], z - j))
  if (j === z) return .1 * blend(head[a], head[a + 2], x - i)
  return .1 * blend(blend(head[a], head[a + 2], x - i), blend(head[b], head[b + 2], x - i), z - j)
}
