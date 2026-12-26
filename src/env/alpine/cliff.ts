import { altitude, bank, clearOfFalls, noise, smooth } from '../../land'
import { signedInland } from '../../worldsim'

// A height field can only slope. Real cliffs break into beds, buttresses and
// blocks that stand out over the drop. Push the drawn surface of steep rock
// outwards, along its own fall line, by an amount fixed to the point in space.
// Every level of detail that uses it therefore meets its neighbours exactly.
// Collision keeps to the plain height field, a few metres away at most.

/** Coarser tiles than this keep the plain surface, in metres across. */
export const cliffTile = 128
const reach = 4

const rib = (u: number, v: number) => 1 - Math.abs(2 * noise(u, v) - 1)
const chance = (k: number) => {
  const s = Math.sin(k * 127.1 + 11.7) * 43758.5453
  return s - Math.floor(s)
}

/** How far rock at this point stands out from the slope, in metres. */
export function standsOut(x: number, y: number, z: number) {
  // Beds dip gently across the range and warp over a few hundred metres.
  const bedding = y + 0.12 * x - 0.08 * z + 26 * noise(x / 173, z / 151) + 5 * noise(x / 41, z / 37)
  let out = 0
  for (const [thick, amount] of [[13.7, 1.7], [5.1, 0.75]] as const) {
    const h = bedding / thick, k = Math.floor(h), f = h - k
    // Each bed has its own strength. Its foot stands proud and its top
    // weathers back, which leaves a shelf under the bed above.
    out += amount * (1.5 * (chance(k + thick) - 0.5) + 0.75 * (0.5 - f))
    out += amount * 1.15 * (noise(x / (0.72 * thick) + 17.3 * k, z / (0.66 * thick) - 9.1 * k) - 0.5)
  }
  const buttress = rib(x / 43 + y / 170, z / 39 - y / 190) - 0.5
  const column = rib(x / 14.3 - y / 95, z / 13.1 + y / 88) - 0.5
  return out + 5.2 * buttress + 1.9 * column
}

function fall(x: number, z: number) {
  const dx = (altitude(x + reach, z) - altitude(x - reach, z)) / (2 * reach)
  const dz = (altitude(x, z + reach) - altitude(x, z - reach)) / (2 * reach)
  return { dx, dz, slope: Math.hypot(dx, dz) }
}

/** Where a steep point of the land is drawn, or undefined to leave it be. */
export function cliffFace(x: number, y: number, z: number) {
  const { dx, dz, slope } = fall(x, z)
  // Nobody can stand on a face this steep, so no one ends up inside it.
  const steep = smooth(1.1, 1.75, slope)
  if (!steep) return
  const dry = smooth(0.06, 0.22, -signedInland(x, z)) * smooth(12, 40, bank(x, z)) * smooth(20, 60, y)
  const amount = steep * dry && steep * dry * clearOfFalls(x, z)
  if (!amount) return
  let out = amount * standsOut(x, y, z)
  // Never lean out over the foot of the wall, where someone may well stand.
  if (out > 0) {
    const full = out
    for (const t of [0.35, 0.7, 1]) out = Math.min(out, full * smooth(1.05, 1.5, fall(x - (dx / slope) * full * t, z - (dz / slope) * full * t).slope))
  }
  // Downhill, with a little lift so shelves stay level instead of sagging.
  return { x: x - (dx / slope) * out, y: y + 0.12 * out, z: z - (dz / slope) * out }
}
