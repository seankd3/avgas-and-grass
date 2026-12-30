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
const wrap = (i: number, n: number) => ((i % n) + n) % n
/** The blue channel of `surfaceNoise`, counted in repeats of the texture. */
export function fieldAt(u: number, v: number) {
  let sum = .5
  for (const { n, amplitude, grid } of octaves ?? lattice()) {
    const x = (u - .5 / size) * n, y = (v - .5 / size) * n, i = Math.floor(x), j = Math.floor(y)
    const a = wrap(i, n), b = wrap(i + 1, n), c = wrap(j, n) * n, d = wrap(j + 1, n) * n
    const s = smooth(0, 1, x - i), t = smooth(0, 1, y - j)
    const near = grid[c + a] + (grid[c + b] - grid[c + a]) * s, far = grid[d + a] + (grid[d + b] - grid[d + a]) * s
    sum += (near + (far - near) * t - .5) * amplitude
  }
  return clamp(sum)
}

type Bed = {
  x: number; z: number; y: number
  /** The three scales of noise the ground is painted with. */
  broad: number; rough: number; grain: number
  slope: number; drainage: number; moisture: number
  /** Metres to the water, by a wavering line and by a straight one, and to the nearest field. */
  shore: number; toe: number; dry: number
  canopy: number
}
/** What the ground shader makes of a place. muskeg.test.ts holds the two together. */
export function flark({ x, z, y, broad, rough, grain, slope, drainage, moisture, shore, toe, dry, canopy }: Bed) {
  const damp = Math.max(drainage + .14 * (1 - smooth(26, 53, shore)), moisture), away = smooth(18, 40, shore) * smooth(18, 40, toe)
  const bog = smooth(.46, .7, damp) * smooth(.968, .999, slope) * (1 - smooth(105, 225, y)) * away * smooth(35, 95, dry + 70 * (broad - .5))
  if (bog <= .44 || dry < 30) return 0
  const a = x * .105 + 30 * (broad - .5) + 3.2 * (rough - .5), b = z * .105 + 30 * (.5 - broad) + 3.2 * (rough - .5)
  const ribs = smooth(.38, .72, .5 + .5 * Math.sin(x * .0067 + z * .0031 + 7 * (broad - .5)) * Math.sin(z * .0079 - x * .0023 + 1.7))
  const bend = 4.6 * Math.sin(z * .029 + 1.9 * Math.sin(x * .0127))
  const strings = clamp(.5 + (.31 * Math.sin(a * 1.08 + b * .58 + bend) + .14 * Math.sin(b * 1.27 - a * .44 + 4 * (rough - .5))) * ribs +
    (.5 - .2 * ribs) * (rough - .5) + (1.2 - ribs) * (.5 - broad) + .38 * (grain - .5))
  const hollow = 1 - smooth(.18, .44, smooth(.45, .73, strings)), sunk = smooth(.52, .64, broad + .3 * (rough - .5) + .1 * (grain - .5))
  return hollow * smooth(.56, .82, bog + .22 * (grain - .52)) * (1 - smooth(.04, .21, canopy)) * smooth(.9945, .9997, slope) * away * (.05 + .95 * sunk)
}

/** Share of open water at a place, 0 on firm ground to 1 in the middle of a pool. `y` is its height and `grade` its slope. */
export function pool(x: number, z: number, y: number, grade: number, { moisture, canopy }: { moisture: number; canopy: number }) {
  if (grade > .1 || y > 225 || moisture < .4) return 0
  const upland = smooth(48, 250, y), u = x + (.38 - .22 * upland) * y, v = z - (.69 - .58 * upland) * y, broad = fieldAt(u / 1610, v / 1610)
  // Ponds gather where peat has sunk. Most bogs have none.
  if (broad < .44) return 0
  const drift = (broad - .5) * upland, rough = fieldAt((u + 51 * drift) / 171, (v - 65 * drift) / 171), grain = fieldAt((x + 7.9 * (rough - .5)) / 24.7, (z - 5.6 * (rough - .5)) / 38.9)
  if (broad + .3 * (rough - .5) + .1 * (grain - .5) <= .52) return 0
  const shore = bank(x, z)
  if (shore <= 18) return 0
  return flark({
    x, z, y, broad, rough, grain, moisture, shore, slope: 1 / Math.hypot(1, grade), toe: shore + 8 * (rough - .5) + 3 * (grain - .38),
    drainage: .33 * (.54 * rough + .46 * broad - .11) + .67 * (.72 * moisture + .49 * (rough - .5)),
    dry: Math.min(apron(x, z), ...stripsBy(x, z).map(s => stripDistance(s, x, z))),
    // Trees cut back for a flight path or a yard shade nothing.
    canopy: canopy > .04 ? Math.min(canopy, treesAt(x, z).canopy) : canopy,
  })
}
