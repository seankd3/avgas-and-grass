import { apron, bank, stripDistance, strips } from '../../land'
import { freshwaterKind, inland, region } from '../../worldsim'

// Test in the precision of the final buffer. The signed tidal bank and the
// simulated bed are independent, even where a stream meets the sea.
export function dryVertex(x: number, z: number) {
  x = Math.fround(x)
  z = Math.fround(z)
  return bank(x, z) > 0 && !inland(x, z)
}

// Enclose the whole prop, including the spaces between its vertices. Keep
// clear of every 20 m interpolation cell touched by a lake or creek. Long
// timbers use a chain of overlapping discs so they can lie along a bank.
export function clearFootprint(x: number, z: number, radius: number) {
  const r = radius + 0.003 // Float32 rounding at the chart edges
  if (bank(x, z) <= 1.5 * r || apron(x, z) < 4 + r ||
      strips.some(s => stripDistance(s, x, z) < 8 + r)) return false
  if (region?.hasFreshwater(x - r, z - r, 2 * r, 0)) {
    for (let u = Math.floor((x - r) / 20) * 20; u <= x + r; u += 20)
      for (let v = Math.floor((z - r) / 20) * 20; v <= z + r; v += 20)
        if (freshwaterKind(u + 10, v + 10)) return false
  }
  return true
}
