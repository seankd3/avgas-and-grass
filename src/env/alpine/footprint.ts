import { approach, apron, bank, strips } from '../../land'
import { nearSupply } from '../../places/settlements'
import { townGap } from '../../clearings'
import { trailGap } from '../../wildlife/trails'
import { freshwaterKind, inland, region, surveyStep as cell, wayGap } from '../../worldsim'

// Test in the precision of the final buffer. The signed tidal bank and the
// simulated bed are independent, even where a stream meets the sea.
export function dryVertex(x: number, z: number) {
  x = Math.fround(x)
  z = Math.fround(z)
  return bank(x, z) > 0 && !inland(x, z)
}

// The apron and approach corridors contain the settlement yards except
// for the lodge pier, which runs out to the lake with fingers to +11 m.
const lodge = strips.find(s => s.type === 'lodge')!
export function nearPier(x: number, z: number, radius = 0) {
  const across = (x - lodge.x) * lodge.cos + (z - lodge.z) * lodge.sin
  const along = (z - lodge.z) * lodge.cos - (x - lodge.x) * lodge.sin
  return across > 30 - radius && across < 470 + radius &&
    along > -13 - radius && along < 23 + radius
}

// Enclose the whole prop, including the spaces between its vertices. Keep
// clear of every interpolation cell touched by a lake or creek. Long
// timbers use a chain of overlapping discs so they can lie along a bank.
export function clearFootprint(x: number, z: number, radius: number) {
  const r = radius + 0.003 // Float32 rounding at the chart edges
  if (bank(x, z) <= 1.5 * r || apron(x, z) < 4 + r ||
      approach(x, z, r) || wayGap(x, z) < r + 0.4 || townGap(x, z) < r || trailGap(x, z) < r || nearPier(x, z, r) || nearSupply(x, z, r)) return false
  if (region?.hasFreshwater(x - r, z - r, 2 * r, 0)) {
    for (let u = Math.floor((x - r) / cell) * cell; u <= x + r; u += cell)
      for (let v = Math.floor((z - r) / cell) * cell; v <= z + r; v += cell)
        if (freshwaterKind(u + cell / 2, v + cell / 2)) return false
  }
  return true
}
