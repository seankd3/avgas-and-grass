import { bank } from '../../land'
import { signedInland } from '../../worldsim'

// Test the coordinates the GPU receives. Leave a millimetre of clearance
// on either water field, including the shallow fringe allowed by barren().
export function dryPlant(x: number, z: number) {
  const u = Math.fround(x), v = Math.fround(z)
  return bank(u, v) > 0.001 && signedInland(u, v) < -0.001
}
