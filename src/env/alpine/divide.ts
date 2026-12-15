type FieldOps = {
  blend: (a: number, b: number, t: number) => number
  smooth: (a: number, b: number, x: number) => number
  noise: (x: number, z: number) => number
  relief: (x: number, z: number, octaves?: number) => number
}

// The exterior seen from the chart's edges recedes in three steps: foothill
// folds and wooded benches at the boundary, a middle ridge, and one long
// backbone divide with spurs that run down toward the valleys. The backbone
// carries a single deep notch east of Last Light. Along-ridge terms use the
// ring angle, so the backbone closes around the chart without a seam. Its
// shapes are broad enough for the coarsest distant tiles, which keeps the
// skyline from turning into a sawtooth.
const notch = [Math.cos(0.2), Math.sin(0.2)]
const spurs = 56
const tau = Math.PI * 2

function smax(a: number, b: number, k: number) {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k))
  return a + (b - a) * h + k * h * (1 - h)
}

export function massif(x: number, z: number, distance: number, ops: FieldOps) {
  const { blend, noise, relief, smooth } = ops
  const warp = noise(z / 1850, x / 3210) - 0.5
  const folds = noise((x + z * 0.47) / 4850 + warp * 0.58, (z - x * 0.36) / 3150)
  const range = smooth(0.22, 0.82, folds)
  const ribs = relief(x, z, 4)
  // The Gulf keeps its existing islands and open straits.
  const gulf = smooth(15000, 19500, z + 5500 * smooth(-21000, -24000, x))
  // Foothills. In the east they reach into the lowland in long spurs with
  // wooded benches between them.
  const lift = 34 + 110 * noise(x / 1300, z / 1680) +
    (110 + (820 + 370 * gulf) * range) * (0.24 + ribs) * (0.86 + warp * 0.55)
  const bench = smooth(16600, 22000, x) * noise(z / 2730, x / 6100)
  const front = smooth(0, 900 + 5700 * bench * bench, distance)
  // Continue the northern ice divide right from the boundary.
  const ice = smooth(-5900, -22400, z) * smooth(21000, 12400, x)
  // Preserve the original exterior profile across the 250 m simulation margin
  // so 220 m upstream wind probes for in-bounds aircraft never change.
  const baseLift = 34 + 110 * noise(x / 1300, z / 1680) +
    (110 + 1190 * range) * (0.24 + ribs) * (0.86 + warp * 0.55)
  const baseFoothills = blend(65 + 155 * ribs, baseLift, front) + ice * (520 + 420 * ribs)
  if (distance <= 250) return baseFoothills
  const foothills = blend(65 + 155 * ribs, lift, front) + ice * (520 + 420 * ribs)
  const blendOut = smooth(250, 1200, distance)
  if (gulf >= 1) return blend(baseFoothills, foothills, blendOut)

  // Distance beyond a rounded ring, so corners don't trace a square.
  const ring = Math.sqrt(Math.sqrt(x * x * x * x + z * z * z * z)) - 22000
  const radius = Math.sqrt(x * x + z * z)
  const angle = Math.atan2(z, x)
  const north = Math.max(0, -z / radius)
  // The northern ice divide stays close to the chart. Elsewhere the
  // backbone stands back beyond a middle ridge.
  const broad = noise(x / 7000, z / 7000) - 0.5
  const axis = 8200 - 3600 * north + 1300 * Math.sin(2 * angle + 0.2) +
    800 * Math.sin(5 * angle + 1.9) + 1500 * broad
  const across = ring - axis
  // Bearing from the notch, only on its own side of the chart.
  const side = x * notch[0] + z * notch[1] > 0 ? (z * notch[0] - x * notch[1]) / radius : 1
  const gap = Math.exp(-((side / 0.032) ** 2))
  // Summits and saddles along the backbone, the deepest of them the notch.
  const summits = smooth(0.2, 0.8, noise(x / 6400 + 7, z / 6400)) * (0.75 + 0.45 * noise(x / 2300, z / 2300))
  const crest = (1650 + 250 * north + 800 * summits + 180 * Math.sin(3 * angle + 2.1)) *
    (1 - 0.36 * gap) + 220 * Math.exp(-(((Math.abs(side) - 0.07) / 0.03) ** 2))
  // Two offset segments overlap like an en echelon range.
  const segment = smooth(-0.35, 0.35, Math.sin(4 * angle + 2.2) + 0.6 * broad)
  const flank = (u: number) => Math.exp(-Math.abs(u) / (u < 0 ? 2000 : 1800))
  const backbone = crest * Math.max(flank(across) * (1 - 0.6 * segment), flank(across - 2700) * segment)
  // Spurs fall from the backbone toward the chart, each one a crest of a
  // warped triangle wave around the ring.
  const phase = (angle / tau) * spurs + 1.4 * (noise(x / 4300, z / 3900) - 0.5) +
    0.35 * Math.sin(across / 2300 + 3 * angle)
  const rib = smooth(0.15, 0.95, 1 - Math.abs(2 * (phase - Math.floor(phase)) - 1))
  const reach = 2200 + 2600 * noise((((Math.floor(phase) % spurs) + spurs) % spurs) * 0.71, 3.3)
  // Each spur leaves the crest at the crest's own height, so the surface
  // stays continuous across the backbone, and dies quickly on the far side.
  const spur = 0.82 * crest * rib * Math.exp(-Math.abs(across) / (across < 0 ? reach : 700))
  // A broken middle ridge, open below the notch so the pass shows.
  const middleAxis = (across + 4300 + 500 * Math.sin(5 * angle + 2.6)) / 1500
  const pieces = noise(x / 3100, z / 3100) - 0.5
  const middle = (1000 + 220 * Math.sin(5 * angle + 0.9) + 380 * pieces) *
    (0.35 + 0.65 * smooth(-0.3, 0.5, Math.sin(9 * angle + 1.7) + 0.8 * pieces)) *
    (1 - 0.7 * Math.exp(-((side / 0.07) ** 2))) * Math.exp(-middleAxis * middleAxis)
  // Gullies cut the flanks more than the crest.
  const ridges = smax(smax(backbone, spur, 220), middle, 220)
  const mountains = ridges * (0.9 + 0.1 * ribs) + 300 * (ribs - 0.7) * smooth(250, 1400, ridges)
  // Narrow the blend toward the Gulf so it meets the early return exactly.
  const shaped = smax(foothills, mountains * (1 - gulf), 1 + 179 * (1 - gulf))
  return blend(baseFoothills, shaped, blendOut)
}
