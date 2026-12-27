import { altitude, bank, clearOfFalls, fold, noise, smooth } from '../../land'
import { signedInland } from '../../worldsim'
import { rockKind } from './bedrock'
import { proud } from './strata'

// A height field can only slope. Real cliffs break into beds, buttresses and
// blocks that stand out over the drop. Push the drawn surface of steep rock
// outwards, along its own fall line, by an amount fixed to the point in space.
// Every level of detail that uses it therefore meets its neighbours exactly.
// Collision keeps to the plain height field, a few metres away at most.

/** Coarser tiles than this keep the plain surface, in metres across. */
export const cliffTile = 128
const reach = 4

const rib = (u: number, v: number) => 1 - Math.abs(2 * noise(u, v) - 1)

/** How far rock at this point stands out from the slope, in metres. */
export function standsOut(x: number, y: number, z: number) {
  // The same beds and joints the shader paints, so its ledges have an edge to
  // stand on and its blocks a corner. Buttresses run through all of them.
  const kind = rockKind(x, z), lift = fold(x, z)
  const blocks = 1.5 * proud(kind, 0, x, y, z, lift) + 1.3 * proud(kind, 1, x, y, z, lift) + 0.5 * proud(kind, 2, x, y, z, lift)
  const buttress = rib(x / 43 + y / 170, z / 39 - y / 190) - 0.5
  const column = rib(x / 14.3 - y / 95, z / 13.1 + y / 88) - 0.5
  return blocks + 4.2 * buttress + 1.3 * column
}

function fall(x: number, z: number) {
  const dx = (altitude(x + reach, z) - altitude(x - reach, z)) / (2 * reach)
  const dz = (altitude(x, z + reach) - altitude(x, z - reach)) / (2 * reach)
  return { dx, dz, slope: Math.hypot(dx, dz) }
}

/**
 * Whether any of a small tile lies on steep ground. Judge that over the same
 * distance as the face itself. The step from one fine point to the next may be
 * level on a ledge, and leaving that behind would tear it out of its wall.
 */
export function nearCliff(x: number, z: number, size: number) {
  const n = Math.max(2, Math.ceil(size / 8))
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) if (fall(x + (size * i) / n, z + (size * j) / n).slope > 0.7) return true
  return false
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
