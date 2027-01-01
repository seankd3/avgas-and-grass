import { ecology as treesAt } from '../ecology'
import { apron, bank, clamp, random, smooth, stripDistance, stripsBy } from '../../land'

// Where shallow water stands in a bog. The ground shader paints these pools
// (muskeg.ts) from the periodic noise of weather.ts. This reads the same noise
// at a point, so that nothing with dry feet is planted in the middle of one.

const size = 512
let octaves: { n: number; amplitude: number; grid: Float32Array }[] | undefined
function lattice() {
  const rng = random(4218)
  octaves = []
  for (let n = 8; n <= size; n *= 2) octaves.push({ n, amplitude: .41 * (8 / n) ** .72, grid: Float32Array.from({ length: n * n }, rng) })
  return octaves
}
/** The blue channel of `surfaceNoise`, counted in repeats of the texture. */
export function fieldAt(u: number, v: number) {
  let sum = .5
  // Asked for every bush and stone. Each grid is a power of two across, so a mask wraps it.
  for (const { n, amplitude, grid } of octaves ?? lattice()) {
    const x = (u - .5 / size) * n, y = (v - .5 / size) * n, i = Math.floor(x), j = Math.floor(y), last = n - 1
    const a = i & last, b = (i + 1) & last, c = (j & last) * n, d = ((j + 1) & last) * n
    const p = x - i, q = y - j, s = p * p * (3 - 2 * p), t = q * q * (3 - 2 * q)
    const near = grid[c + a] + (grid[c + b] - grid[c + a]) * s, far = grid[d + a] + (grid[d + b] - grid[d + a]) * s
    sum += (near + (far - near) * t - .5) * amplitude
  }
  return clamp(sum)
}

type Bed = {
  x: number; z: number; y: number
  /** The noise the ground is painted with, and `sag`, where the peat has sunk. */
  broad: number; rough: number; grain: number; sag: number
  slope: number; moisture: number
  /** Metres to the water, by a wavering line and by a straight one, and to the nearest field. */
  shore: number; toe: number; dry: number
  canopy: number
}
/** Where the ground shader reads the noise that sinks the peat, in repeats of the texture. */
export function sagAt(x: number, z: number, broad: number, rough: number) {
  const a = x + 83 * (rough - .5) - 104 * (broad - .5), b = z + 58 * (rough - .5) + 151 * (broad - .5)
  return [(.819 * a + .574 * b) / 1130, (.819 * b - .574 * a) / 1130] as const
}
/** What the ground shader makes of a place. muskeg.test.ts holds the two together. */
export function flark({ x, z, y, broad, rough, grain, sag, slope, moisture, shore, toe, dry, canopy }: Bed) {
  const bank = smooth(18, 40, shore) * smooth(18, 40, toe)
  const bog = smooth(.46, .7, moisture + .2 * (rough - .5)) * smooth(.968, .999, slope) * (1 - smooth(105, 225, y)) * bank * smooth(35, 95, dry + 70 * (broad - .5))
  if (bog <= 0) return 0
  const a = x * .105 + 30 * (sag - .5) + 3.2 * (rough - .5), b = z * .105 + 30 * (.5 - sag) + 3.2 * (rough - .5)
  const ribs = smooth(.38, .72, .5 + .5 * Math.sin(x * .0067 + z * .0031 + 7 * (broad - .5)) * Math.sin(z * .0079 - x * .0023 + 1.7))
  const bend = 4.6 * Math.sin(z * .029 + 1.9 * Math.sin(x * .0127))
  const top = .5 + (.31 * Math.sin(a * 1.08 + b * .58 + bend) + .14 * Math.sin(b * 1.27 - a * .44 + 4 * (rough - .5))) * ribs +
    (.5 - .2 * ribs) * (rough - .5) + (1.2 - .9 * ribs) * (.5 - sag) + .3 * (grain - .5)
  const sunk = smooth(.49, .62, sag + .2 * (rough - .5) + .1 * (grain - .5))
  const brimful = (.42 + .58 * sunk) * smooth(.5, .8, bog + .16 * (grain - .5)) * (1 - smooth(.25, .5, canopy)) * smooth(.9945, .9992, slope) * bank * smooth(20, 45, dry)
  return smooth(-.03, .03, .94 * brimful - .36 - top)
}

/** Share of open water at a place, 0 on firm ground to 1 out in a pool. `y` is its height and `grade` its slope. */
export function pool(x: number, z: number, y: number, grade: number, { moisture, canopy }: { moisture: number; canopy: number }) {
  if (grade > .1 || y > 225 || moisture < .4) return 0
  const shore = bank(x, z)
  if (shore <= 18) return 0
  const upland = smooth(48, 250, y), u = x + (.38 - .22 * upland) * y, v = z - (.69 - .58 * upland) * y, broad = fieldAt(u / 1610, v / 1610)
  const drift = (broad - .5) * upland, rough = fieldAt((u + 51 * drift) / 171, (v - 65 * drift) / 171), grain = fieldAt((x + 7.9 * (rough - .5)) / 24.7, (z - 5.6 * (rough - .5)) / 38.9)
  const bed = {
    x, z, y, broad, rough, grain, moisture, shore, slope: 1 / Math.hypot(1, grade), toe: shore + 8 * (rough - .5) + 3 * (grain - .38),
    sag: fieldAt(...sagAt(x, z, broad, rough)), dry: 1000, canopy: 0,
  }
  // The trees and the fields take the longest to ask, and can only dry a place out.
  if (!flark(bed)) return 0
  return flark({
    ...bed, dry: Math.min(apron(x, z), ...stripsBy(x, z).map(s => stripDistance(s, x, z))),
    // No tree grows this near the level of the sea (patch.ts), and those cut back for
    // a flight path or a yard shade nothing.
    canopy: y <= 2.4 ? 0 : canopy > .25 ? Math.min(canopy, treesAt(x, z).canopy) : canopy,
  })
}
