import { altitude, noise } from '../../land'
import { tread, type Line, type Trails } from '../../wildlife/trails'
import type { Stroke } from './mask'

// The trough from its shoulders to its floor: share of the width, of the depth and of the wear.
const trough = [[1.7, 0.12, 0.3], [1.2, 0.35, 0.55], [0.9, 0.65, 0.8], [0.6, 1, 1]] as const
const pace = 0.6 // m of trail between one wander and the next

/**
 * Game trails, drawn with the marks: a shallow trough of bare soil between trampled plants, never
 * quite straight or even, and, close by, the prints of whoever walked there. They are worn every
 * day, so weather never takes them. `lying` is the snow at a height, m, which hides them.
 */
export function wornTrails(trails: Pick<Trails, 'within'>, lying: (height: number) => number) {
  const heights = new WeakMap<Line, Float32Array>()
  function height(line: Line, k: number) {
    let known = heights.get(line)
    if (!known) heights.set(line, (known = new Float32Array(line.x.length).fill(NaN)))
    return known[k] === known[k] ? known[k] : (known[k] = altitude(line.x[k], line.z[k]))
  }
  return (x0: number, z0: number, x1: number, z1: number, texel: number, stroke: Stroke) =>
    trails.within(x0, z0, x1, z1, (line, k) => {
      const { x, z, use } = line, dx = x[k + 1] - x[k], dz = z[k + 1] - z[k], length = Math.hypot(dx, dz)
      if (!length) return
      const snow = lying(height(line, k)), sin = dx / length, cos = dz / length, half = tread(use)
      const deep = 0.028 + 0.02 * use - snow
      if (deep <= 0) return
      // From the air the tread and its trampled edges are one line.
      if (texel >= 1) return stroke(x[k], z[k], sin, cos, length, 2 * half + 1, deep, 0, 0, 0, 0.24 + 0.08 * use)
      const step = texel < 0.1 ? pace : length
      for (let u = 0; u < length; u += step) {
        const px = x[k] + sin * u, pz = z[k] + cos * u
        const wander = 0.5 * half * (noise(px * 1.3, pz * 1.3) - 0.5), room = 0.75 + 0.5 * noise(px * 0.9 + 40, pz * 0.9)
        for (const [width, share, bare] of trough)
          stroke(px + cos * wander, pz - sin * wander, sin, cos, Math.min(step, length - u), 2 * half * width * room, deep * share, 0, 0, 0, 0.24 * bare)
      }
      if (texel < 0.1)
        for (let n = 0; n < 5; n++) {
          // Two files of feet, never quite in step. The same prints each time it is drawn.
          const own = Math.abs(Math.sin(12.9898 * x[k] + 78.233 * z[k] + 37.7 * n)), side = (n % 2 ? 0.55 : -0.55) * half + 0.1 * (own - 0.5)
          const u = ((n + 0.3 + 0.4 * own) / 5) * length
          stroke(x[k] + sin * u + cos * side, z[k] + cos * u - sin * side, sin, cos, 0.1 + 0.05 * own, 0.11, deep + 0.016, 2, 0.3, 0, 0.44)
        }
    })
}
