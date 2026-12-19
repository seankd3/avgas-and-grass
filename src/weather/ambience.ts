import { Vector3 } from 'three'
import { altitude, bank } from '../land'
import { clamp, smooth } from '../math'
import { freshwaterKind, region } from '../worldsim'
import { tidalResponse } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'
import type { Atmosphere } from './atmosphere'

// What the weather and the land sound like where the listener is, in the units `Sound.update`
// takes (src/audio/README.md): rain, snow, wind and river 0..1 and the height above the ground.
export type Ambience = { rain: number; snow: number; wind: number; river: number; altitudeAgl: number }
// Overhead: nothing, the open-fronted hangar, or a built shelter's walls and roof.
export type Cover = 'open' | 'hangar' | 'shelter'
type Position = { x: number; y: number; z: number }

// A gale in the spruce, m/s.
export const gale = 16
// The braided tidal rivers rush over their gravel bars a couple of hundred metres off; the
// surveyed creeks are smaller and carry less far.
const riverReach = 220
const creekReach = 50
const creek = 0.7
// What still comes through overhead and around: a shelter's walls muffle more than the hangar.
const muffle: Record<Cover, Omit<Ambience, 'altitudeAgl'>> = {
  open: { rain: 1, snow: 1, wind: 1, river: 1 },
  hangar: { rain: 0.45, snow: 0.3, wind: 0.4, river: 0.7 },
  shelter: { rain: 0.3, snow: 0, wind: 0.25, river: 0.45 },
}

const unit = (x: number) => (Number.isFinite(x) ? clamp(x) : 0)

/**
 * How loud running water is at (x, z), 0..1. Calm water is silent: tidal lakes (frozen or not),
 * surveyed lakes and the open gulf beyond the delta. Spring stage runs loudest, winter's low
 * flow under the shore ice quietest.
 */
export function riverNear(x: number, z: number, season: Season) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0
  let level = 0
  const d = bank(x, z)
  if (d < riverReach) {
    // Follow the shore distance field down into actual water before asking whether it flows.
    let wx = x,
      wz = z,
      wd = d
    for (let step = 0; step < 4 && wd > 0; step++) {
      const gx = bank(wx + 2, wz) - bank(wx - 2, wz),
        gz = bank(wx, wz + 2) - bank(wx, wz - 2)
      const g = Math.hypot(gx, gz)
      if (g < 1e-6) break
      const move = Math.min(wd + 4, riverReach)
      wx -= (gx / g) * move
      wz -= (gz / g) * move
      wd = bank(wx, wz)
    }
    // Require confirmed water: dry terrain must never classify as a river.
    // Reach and attenuation both use d = bank(x, z) so the level fades smoothly to 0 at riverReach.
    if (wd <= 0) {
      // The tidal response flows 1 in the rivers, fades to 0 out in the gulf and is -1 in the lakes.
      level = clamp(tidalResponse(wx, wz)) * (1 - smooth(0, riverReach, Math.max(0, d)))
    }
  }
  if (!region || region.hasFreshwater(x - creekReach, z - creekReach, 2 * creekReach, 0)) {
    const cell = region ? 20 : 10
    const u0 = Math.floor((x - creekReach) / cell) * cell
    const v0 = Math.floor((z - creekReach) / cell) * cell
    let nearest = creekReach
    for (let u = u0; u <= x + creekReach; u += cell) {
      const dx = Math.max(u - x, 0, x - (u + cell))
      if (dx >= nearest) continue
      for (let v = v0; v <= z + creekReach; v += cell) {
        const dz = Math.max(v - z, 0, z - (v + cell))
        const dist = Math.hypot(dx, dz)
        if (dist >= nearest) continue
        if (freshwaterKind(u + cell / 2, v + cell / 2) === 'stream') nearest = dist
      }
    }
    if (nearest < creekReach) level = Math.max(level, creek * (1 - smooth(0, creekReach, nearest)))
  }
  const flow = (season.frozenLakes ? 0.6 : 0.85) + 0.15 * clamp(season.riverStageM / 0.85, -1, 1)
  return clamp(level * flow)
}

const air = { cloud: 0, above: 0, rain: 0, snow: 0, liquid: 0, visibility: 0, temp: 0 }
const breeze = new Vector3()

/** The weather and the land heard at the listener. Every field is finite. */
export function ambience(
  weather: Pick<Atmosphere, 'sample' | 'windAt' | 'time'>,
  season: Season,
  at: Position,
  cover: Cover = 'open',
  out: Ambience = { rain: 0, snow: 0, wind: 0, river: 0, altitudeAgl: 0 },
) {
  const { x, y, z } = at
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    out.rain = out.snow = out.wind = out.river = out.altitudeAgl = 0
    return out
  }
  const ground = altitude(x, z)
  const m = muffle[cover]
  // Rain and snow fall where the listener is: none above the cloud tops.
  weather.sample(at, air)
  out.rain = unit(air.rain) * m.rain
  out.snow = unit(air.snow) * m.snow
  // The trees answer the wind at their crowns, whatever height it is heard from.
  weather.windAt(x, ground + 10, z, weather.time, breeze)
  out.wind = unit(Math.hypot(breeze.x, breeze.z) / gale) * m.wind
  out.river = riverNear(x, z, season) * m.river
  const agl = y - ground
  out.altitudeAgl = Number.isFinite(agl) ? Math.max(0, agl) : 0
  return out
}
