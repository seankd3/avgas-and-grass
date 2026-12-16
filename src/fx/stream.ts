import { altitude, bank, clamp, river, smooth, tidalLake, waterWidth } from '../land'
import type { Season } from '../wilderness/seasons'
import { contact } from '../wilderness/water'
import { freshwaterKind, runoff } from '../worldsim'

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
  if (out.depth > 0.03) current(out, x, z, y)
  return out
}

export function clear(out: WaterProbe) {
  out.x = out.z = NaN
  out.season = undefined
  out.top = out.depth = out.flowX = out.flowZ = 0
  out.ice = false
  return out
}

// A reduced copy of the surface current baked into the river mesh
// (env/water/channel.ts): the trunk runs down its centreline toward +z,
// fastest in deep mid-channel water; raised streams follow the drainage
// grid. Lakes, side channels off the trunk and the open sea carry none.
function current(out: WaterProbe, x: number, z: number, y: number) {
  const depth = out.depth
  if (tidalLake(x, z)) return
  if (y > 0) {
    if (freshwaterKind(x, z) !== 'stream') return
    const sample = runoff(x, z, true)
    if (!sample?.stream) return
    const speed = Math.min(3, 0.025 * Math.sqrt(sample.area))
    out.flowX = Math.cos(sample.angle) * speed
    out.flowZ = Math.sin(sample.angle) * speed
    return
  }
  const shore = bank(x, z)
  const channel = smooth(-164, -96, shore) * (1 - smooth(0, 24, shore))
  const width = waterWidth(z)
  const offset = x - river(z)
  if (!channel || Math.abs(offset) > width + 24) return
  const lane = clamp(offset / width, -1, 1)
  const slope = (river(z + 10) + lane * waterWidth(z + 10) - river(z - 10) - lane * waterWidth(z - 10)) / 20
  const rate = clamp(62 / width, 0.08, 1.35)
  const speed = channel * rate * (0.32 + 1.25 * smooth(0, 1.7, depth) + 0.87 * smooth(1, 4, depth))
  const inv = 1 / Math.hypot(slope, 1)
  out.flowX = slope * inv * speed
  out.flowZ = inv * speed
}

// Half-angle of a point source's wake. Deep water keeps Kelvin's 19.5°
// cusp, which opens toward a broad bow wave near the shallow-water wave
// speed; beyond it only the Mach-like asin(1/Fr) wedge remains, so a tyre
// planing over a bar leaves a narrow V and the same pass over a pool a wide one.
const kelvin = Math.asin(1 / 3)
export function wakeAngle(speed: number, depth: number) {
  const froude = Math.max(0, speed) / Math.sqrt(9.81 * Math.max(0.02, depth))
  if (!(froude < 1.05)) return Number.isFinite(froude) ? Math.asin(1 / froude) : 0
  return kelvin + (Math.asin(1 / 1.05) - kelvin) * smooth(0.6, 1.05, froude)
}
