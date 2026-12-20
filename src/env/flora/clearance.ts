import { bank } from '../../land'
import { signedInland } from '../../worldsim'

export type BankSample = { x: number; z: number; shore: number }
const clearance = .001

// In this part of land.ts only the central channel contributes to bank().
// Its centre moves at most 1.44 m/m and its width 0.161 m/m before bars.
// Each bar correction adds at most 0.194 * 3.275 (turn weight × amplitude)
// + 1.5 * (4.9/27 + 1.65/8.5) for the two smooth noise slopes. Thus the
// bank moves < 4.1 m/m along z, and the distance changes ≤ 1 m/m across x.
// Leave an extra millimetre for rounding before skipping a vertex query.
function aboveBank(root: BankSample, x: number, z: number) {
  return Math.abs(root.x) < 2500 && Math.abs(x) < 2500 &&
    Math.abs(root.z) < 3500 && Math.abs(z) < 3500 &&
    root.shore > Math.abs(x - root.x) + 4.1 * Math.abs(z - root.z) + 2 * clearance
}

// Test the coordinates the GPU receives. Leave a millimetre of clearance
// on either water field, including the shallow fringe allowed by barren().
export function dryPlant(x: number, z: number, root?: BankSample) {
  const u = Math.fround(x), v = Math.fround(z)
  return ((root && aboveBank(root, u, v)) || bank(u, v) > clearance) && signedInland(u, v) < -clearance
}
