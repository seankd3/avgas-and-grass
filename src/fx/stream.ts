import { surfaceCurrent } from '../env/water/channel'
import { altitude } from '../land'
import type { Season } from '../wilderness/seasons'
import { contact } from '../wilderness/water'

// What a splash or a prop blast meets at one point: the surface it lands
// on, the liquid depth above the bed, and the surface current (m/s, world x/z).
export function waterProbe() {
  return { x: NaN, z: NaN, season: undefined as Season | undefined, top: 0, depth: 0, ice: false, flowX: 0, flowZ: 0 }
}
export type WaterProbe = ReturnType<typeof waterProbe>

// Resample only after moving a metre, so a hovering or taxiing aircraft
// costs one lookup per metre of travel rather than one per frame.
export function probe(out: WaterProbe, x: number, z: number, season: Season) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return clear(out)
  if (out.season === season && (x - out.x) ** 2 + (z - out.z) ** 2 < 1) return out
  const y = altitude(x, z)
  const { top, bed, ice } = contact(x, z, season, y)
  out.x = x
  out.z = z
  out.season = season
  out.top = top
  out.ice = ice
  out.depth = ice ? 0 : Math.max(0, top - bed)
  out.flowX = out.flowZ = 0
  if (out.depth > 0.03) {
    const [fx, fz] = surfaceCurrent(x, z, out.depth, altitude, y)
    out.flowX = fx
    out.flowZ = fz
  }
  return out
}

export function clear(out: WaterProbe) {
  out.x = out.z = NaN
  out.season = undefined
  out.top = out.depth = out.flowX = out.flowZ = 0
  out.ice = false
  return out
}
