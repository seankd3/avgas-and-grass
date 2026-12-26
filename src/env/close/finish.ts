import { DataUtils } from 'three'
import { core, fine, margin, side, type Square } from './erode'

/** Texels along one square. */
export const span = core / fine
export type Finished = {
  /** Change in height in millimetres, (span + 1) nodes a side. */
  heights: Int16Array
  /** Half floats: height in metres, its fall along x and z, and loose material. */
  texels: Uint16Array
}

/** Ease a square into its eight neighbours, given in reading order. */
export function finish(near: (Square | undefined)[], scale = 1, gain = 1): Finished | undefined {
  if (!near[4]) return
  const n = span + 1, edge = margin / fine
  const wide = n + 2 // one more on every side for the slopes
  const h = new Float32Array(wide * wide), skin = new Float32Array(wide * wide)
  // A square counts for half at its own edge and nothing past its margin.
  const weigh = (k: number) => {
    const inside = Math.min(k, span - k)
    return inside >= edge ? 1 : 0.5 + 0.5 * inside / edge
  }
  for (let j = 0; j < wide; j++) {
    const v = j - 1, wv = weigh(v), bv = v < edge ? -1 : v > span - edge ? 1 : 0
    for (let i = 0; i < wide; i++) {
      const u = i - 1, wu = weigh(u), bu = u < edge ? -1 : u > span - edge ? 1 : 0
      let sum = 0, loose = 0
      for (const [db, w1] of bv ? [[0, wv], [bv, 1 - wv]] : [[0, 1]])
        for (const [da, w2] of bu ? [[0, wu], [bu, 1 - wu]] : [[0, 1]]) {
          const s = near[(db + 1) * 3 + da + 1], w = w1 * w2
          if (!s || w <= 0) continue
          const at = (v - db * span + edge) * side + u - da * span + edge
          sum += w * gain * s.delta[at]
          loose += w * s.loose[at]
        }
      h[j * wide + i] = sum / 1000
      skin[j * wide + i] = loose / 255
    }
  }
  const heights = new Int16Array(n * n), texels = new Uint16Array(4 * span * span), half = DataUtils.toHalfFloat
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const c = (j + 1) * wide + i + 1
      heights[j * n + i] = h[c] * 1000
      if (i === span || j === span) continue
      const o = 4 * (j * span + i)
      texels[o] = half(h[c] * scale)
      texels[o + 1] = half((h[c + 1] - h[c - 1]) / (2 * fine))
      texels[o + 2] = half((h[c + wide] - h[c - wide]) / (2 * fine))
      texels[o + 3] = half(skin[c])
    }
  return { heights, texels }
}
