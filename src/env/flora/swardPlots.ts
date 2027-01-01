import { surveyAltitude as altitude, approach, apron, bank, barren, ecology, noise, random, smooth, stripDistance, stripsBy } from '../../land'
import { nearSupply } from '../../places/settlements'
import { freshwaterKind } from '../../worldsim'
import { trailGap } from '../../wildlife/trails'
import { nearPier } from '../alpine/footprint'
import { soilless } from '../ecology'
import { bluejoint, exposedLitter, heathMat } from './groundGroups'
import { pool } from './pools'

// Where the grass of sward.ts stands. No drawing here, so that a worker can lay it out.

// The short, continuous layer underneath the taller sedges. Each instance
// scatters a handful of shoots across the local terrain triangle.
export const pitch = 4, step = pitch / 2, stride = 10
// Each shoot stands in the soil a little below its tuft.
export const sunk = .09
// Keep the sparse layer underfoot too. Its plants never have to appear,
// move or change shape as the detailed shoots thin out on a walk.
export type Layer = { reach: number; inner: number; columns: number; rows: number; coarse: boolean; broad: number; budget: number; tall?: boolean; /** Metres the eye goes before it is gathered again. */ every?: number }
const close: Layer = { reach: 9.3, inner: 0, columns: 12, rows: 8, coarse: false, broad: 1, budget: Infinity }
const meadow: Layer = { reach: 21.5, inner: 0, columns: 6, rows: 4, coarse: true, broad: 2.18, budget: Infinity }
// Loose, wider tufts carry the meadow to the trees, so it never ends in a
// ring around the pilot. Fill it over a few frames after a descent.
const beyond: Layer = { reach: 46, inner: 13, columns: 3, rows: 3, coarse: true, broad: 4.1, budget: 20 }
// Bluejoint stands over all of that, thick enough to hide the ground, and is
// seen from much farther off. Its leaves are no wider for being so tall.
const stands: Layer[] = [
  { reach: 7.5, inner: 0, columns: 8, rows: 7, coarse: false, broad: .62, budget: 6, tall: true, every: 2 },
  { reach: 36, inner: 0, columns: 6, rows: 4, coarse: true, broad: 1.15, budget: 10, tall: true, every: 3 },
  { reach: 92, inner: 27, columns: 3, rows: 2, coarse: true, broad: 2.7, budget: 14, tall: true, every: 4 },
]

/** Every layer, as the worker counts them. */
export const grassLayers = [close, meadow, beyond, ...stands]

// Grass grows in tussocks about a stride apart. One tussock shares its lean,
// its colour and its vigour across all three rings.
const tussock = .9
export function clump(x: number, z: number) {
  let best = Infinity, cx = 0, cz = 0, kind = 0
  const u = Math.floor(x / tussock), v = Math.floor(z / tussock)
  for (let i = u - 1; i <= u + 1; i++) for (let j = v - 1; j <= v + 1; j++) {
    let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263)
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    n ^= n >>> 16
    const a = (i + (n & 0xffff) / 65536) * tussock, b = (j + (n >>> 16) / 65536) * tussock
    const d = (a - x) ** 2 + (b - z) ** 2
    if (d < best) best = d, cx = a, cz = b, kind = n
  }
  const own = Math.imul(kind, 0x68bc21eb)
  const bearing = (own & 0xff) / 256 * Math.PI * 2, lean = .1 + .3 * (own >>> 8 & 0xff) / 255
  return {
    x: cx, z: cz, leanX: lean * Math.cos(bearing), leanZ: lean * Math.sin(bearing),
    tint: (own >>> 16 & 0xff) / 255, vigour: (own >>> 24) / 255,
  }
}

// Match the two triangles in each 2 m terrain cell. Sample only the four
// corners, even in a dense stand. No altitude queries per blade.
export function grassPlot(i: number, j: number, { coarse, columns, rows, broad, tall }: Layer) {
  const data: number[] = []
  const rng = random(Math.imul(i, 49669) ^ Math.imul(j, 1973) ^ (tall ? 60013 * columns : broad > 3 ? 27103 : coarse ? 5839 : 919))
  // The four cells of a plot share their corners.
  const corners = new Map<number, number>()
  const corner = (x: number, z: number) => {
    const key = (x - i * pitch) * 8 + z - j * pitch
    let y = corners.get(key)
    if (y === undefined) corners.set(key, y = altitude(x, z))
    return y
  }
  for (let x = i * pitch; x < (i + 1) * pitch; x += 2)
    for (let z = j * pitch; z < (j + 1) * pitch; z += 2) {
      const cx = x + 1, cz = z + 1
      if (apron(cx, cz) < 3 || bank(cx, cz) < 6 || barren(cx, cz) || freshwaterKind(cx, cz) ||
          nearSupply(cx, cz, 2) || nearPier(cx, cz, 2) ||
          stripsBy(cx, cz).some(s => stripDistance(s, cx, cz) < (s.surface === 'sand' ? 55 : 2))) continue
      const a = corner(x, z), b = corner(x + 2, z), c = corner(x, z + 2), d = corner(x + 2, z + 2)
      if (Math.min(a,b,c,d) < .75 || Math.max(a,b,c,d) - Math.min(a,b,c,d) > 1.1) continue
      const site = ecology(cx, cz)
      if (soilless(Math.max(a,b,c,d), site?.scree, 480)) continue
      const lush = bluejoint(site, approach(cx, cz))
      // Sedge stands thin in a bog pool and nothing stands in the middle.
      const pond = site ? pool(cx, cz, a, Math.max(Math.abs(d - a), Math.abs(b - c)) / 2.83, site) : 0, firm = 1 - .94 * smooth(.12, .55, pond)
      if (tall) {
        // Mown beside a field, and trodden down along a trail.
        const room = Math.min(smooth(8, 26, Math.min(200, ...stripsBy(cx, cz).map(s => stripDistance(s, cx, cz)))), smooth(1.5, 6, trailGap(cx, cz)), smooth(3, 14, apron(cx, cz)))
        const share = lush * room * firm
        if (share < .08) continue
        for (let k = 0; k < columns * rows; k++) {
          const u = (k % columns + rng()) / columns, v = (Math.floor(k / columns) + rng()) / rows
          const px = x + 2 * u, pz = z + 2 * v, group = clump(px, pz)
          // It spreads by its roots in broad stands with ragged edges, each stand of one height and hue.
          const stand = noise(px / 19 + 3, pz / 23), edge = noise(px / 5.3, pz / 4.7 - 11)
          if (rng() > smooth(.12, .5, share * (.55 + .9 * stand) + .35 * (edge - .5))) continue
          const dx = u > v ? b - a : d - c, dz = d - a - dx, y = a + dx * u + dz * v
          const h = (.5 + .34 * stand + .16 * edge) * (.78 + .34 * group.vigour) * (.82 + .3 * rng()) * (.6 + .4 * share)
          // The wind has combed each stand its own way, and each tussock a little off that.
          const way = 9 * noise(px / 44 + 17, pz / 41) + 1.1 * (group.tint - .5) + .7 * (rng() - .5)
          data.push(px, y - .008, pz, h, way, Math.min(1, .62 * noise(px / 31 - 7, pz / 27) + .2 * group.tint + .14 * rng()), dx * .5, dz * .5,
            -.3 * Math.sin(way) + .5 * group.leanX, .3 * Math.cos(way) + .5 * group.leanZ)
        }
        continue
      }
      // Little light comes down through it to whatever is short.
      const growth = firm * (1 - .75 * smooth(.3, .8, lush)) * (1 - (site?.scree ?? 0)) * (1 - .54 * (site?.canopy ?? 0))
      const trodden = trailGap(cx, cz) < 2
      // On tundra the sedge stays ankle high and pale among the shrubs.
      const mat = heathMat(site)
      for (let k = 0; k < columns * rows; k++) {
        // Jitter a candidate in each slot, then thin the whole stand
        // with the same dappled light and litter gaps as the taller cover.
        let u = (k % columns + rng()) / columns, v = (Math.floor(k / columns) + rng()) / rows
        // Draw it in towards its tussock, but never off the ground it stands on.
        const group = clump(x + 2*u, z + 2*v)
        const a2 = u + .32 * ((group.x - x) / 2 - u), b2 = v + .32 * ((group.z - z) / 2 - v)
        if (a2 >= 0 && a2 < 1 && b2 >= 0 && b2 < 1) u = a2, v = b2
        const px = x + 2*u, pz = z + 2*v
        const patch = noise(px / 4, pz / 4), heath = noise(px / 8 - 13, pz / 6)
        const light = noise(px / 1.7, pz / 1.7 + 16)
        const density = growth * (1 - .3 * mat) * (.48 + .45 * smooth(.12, .64, .68 * light + .32 * patch))
        // None on a game trail, and little that is whole beside it.
        const left = trodden ? smooth(0, .55, trailGap(px, pz)) : 1
        if (rng() > density * left * (exposedLitter(patch, heath) ? .6 : 1)) continue
        const dx = u > v ? b - a : d - c, dz = d - a - dx
        const y = a + dx * u + dz * v
        // Low cover still has long, fine leaves in the gaps between
        // tussocks. Avoid reducing their height and count in equal measure.
        // Broad drifts of taller seed grass rise through low litter.
        const h = (.88 + .24 * group.vigour) * (1 - .42 * mat) * (coarse
          ? (.23 + .15 * rng()) * (.72 + .54 * light + .24 * patch)
          : (.19 + .17 * rng()) * (.86 + .32 * density))
        data.push(px, y - .008, pz, h, rng() * Math.PI * 2, Math.min(1, .6 * heath + .22 * mat + .22 * group.tint + .18 * rng()), dx * .5, dz * .5,
          group.leanX, group.leanZ)
      }
    }
  return { data: new Float32Array(data) }
}

