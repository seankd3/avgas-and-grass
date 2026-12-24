import type { Color } from 'three'
import { clamp } from '../land'
import { type Air, airHeight, altitude, dustHeight, dustScatter, earth, exit, gathered, ozoneDensity } from './air'

// Light that has bounced more than once, per unit of sunlight, at a height and
// sun angle. After the first bounce it arrives from nearly every side, so each
// further bounce returns the same mean fraction and the series has a closed
// sum (Hillaire 2020). The light vector takes the exact sun angle and the
// columns are linear in its cosine, so the table covers the whole sky.
const rows = 16, columns = 33, directions = 64, steps = 24
// Forest, tundra and water seen from above.
const albedo = 0.15

type Sunlight = (height: number, slope: number, out: Color) => Color

export function multipleScattering(air: Air, sunlight: Sunlight, light: Color) {
  const table = new Float32Array(rows * columns * 3)
  // Mean fraction of a uniform glow that one more bounce returns.
  const returned = new Float32Array(rows * 3)
  const first = new Float64Array(columns * 3), through = new Float64Array(3), sent = new Float64Array(3)
  const heights = Array.from({ length: rows }, (_, i) => 80 * (i / (rows - 1)) ** 2)
  for (const [i, height] of heights.entries()) {
    // Off the surface itself, so level rays know which side they are on.
    const r = earth + Math.max(height, 0.001)
    first.fill(0)
    for (let n = 0; n < directions; n++) {
      // Additive low-discrepancy directions, even over the sphere.
      const y = 2 * ((0.5 + n * 1.324717957244746) % 1) - 1
      const azimuth = 2 * Math.PI * ((0.5 + n * 1.754877666246693) % 1)
      const across = Math.sqrt(1 - y * y) * Math.cos(azimuth)
      const inside = r * r * (y * y - 1) + earth * earth
      const ground = y < 0 && inside >= 0
      const distance = ground ? -r * y - Math.sqrt(inside) : exit(r, y)
      // Shorter steps near the start, where the air is usually thickest.
      through.fill(1)
      let start = 0
      for (let k = 1; k <= steps; k++) {
        const end = distance * (k / steps) ** (ground ? 1 : 2)
        const t = 0.5 * (start + end), h = Math.max(0, altitude(r, y, t))
        const gas = Math.exp(-h / airHeight), dust = air.mie * Math.exp(-h / dustHeight), o = ozoneDensity(h)
        const step = end - start
        start = end
        for (let c = 0; c < 3; c++) {
          const extinction = gas * air.rayleigh[c] + dust + o * air.ozone[c]
          sent[c] = through[c] * gathered(gas * air.rayleigh[c] + dustScatter * dust, extinction, step) / directions
          returned[3 * i + c] += sent[c]
          through[c] *= Math.exp(-step * extinction)
        }
        for (let j = 0; j < columns; j++) {
          const sun = 2 * j / (columns - 1) - 1
          const slope = (r * sun + t * (y * sun + across * Math.sqrt(1 - sun * sun))) / (earth + h)
          sunlight(h, clamp(slope, -1, 1), light)
          first[3 * j] += sent[0] * light.r / (4 * Math.PI)
          first[3 * j + 1] += sent[1] * light.g / (4 * Math.PI)
          first[3 * j + 2] += sent[2] * light.b / (4 * Math.PI)
        }
      }
      if (!ground) continue
      for (let j = 0; j < columns; j++) {
        const sun = 2 * j / (columns - 1) - 1
        const slope = clamp((r * sun + distance * (y * sun + across * Math.sqrt(1 - sun * sun))) / earth, -1, 1)
        if (slope <= 0) continue
        sunlight(0, slope, light)
        const bounce = slope * albedo / (Math.PI * directions)
        first[3 * j] += through[0] * light.r * bounce
        first[3 * j + 1] += through[1] * light.g * bounce
        first[3 * j + 2] += through[2] * light.b * bounce
      }
    }
    for (let j = 0; j < columns; j++)
      for (let c = 0; c < 3; c++)
        table[3 * (i * columns + j) + c] = first[3 * j + c] / (1 - returned[3 * i + c])
  }
  function lookup(height: number, slope: number, out: Color) {
    const x = (columns - 1) * clamp(0.5 + 0.5 * slope), y = (rows - 1) * Math.sqrt(clamp(height / 80))
    const i = Math.min(columns - 2, Math.floor(x)), j = Math.min(rows - 2, Math.floor(y))
    const a = 3 * (j * columns + i), b = a + 3 * columns, u = x - i, v = y - j
    const w00 = (1 - u) * (1 - v), w01 = u * (1 - v), w10 = (1 - u) * v, w11 = u * v
    return out.setRGB(
      w00 * table[a] + w01 * table[a+3] + w10 * table[b] + w11 * table[b+3],
      w00 * table[a+1] + w01 * table[a+4] + w10 * table[b+1] + w11 * table[b+4],
      w00 * table[a+2] + w01 * table[a+5] + w10 * table[b+2] + w11 * table[b+5],
    )
  }
  return { lookup, returned }
}
