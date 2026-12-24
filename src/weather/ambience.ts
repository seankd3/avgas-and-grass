import { Vector3 } from 'three'
import { altitude, clamp, smooth } from '../land'
import { freshwaterKind, region, runoff, surveyStep } from '../worldsim'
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
// How far the biggest rivers are heard, m.
const reach = 160
// What still comes through overhead and around: a shelter's walls muffle more than the hangar.
const muffle: Record<Cover, Omit<Ambience, 'altitudeAgl'>> = {
  open: { rain: 1, snow: 1, wind: 1, river: 1 },
  hangar: { rain: 0.45, snow: 0.3, wind: 0.4, river: 0.7 },
  shelter: { rain: 0.3, snow: 0, wind: 0.25, river: 0.45 },
}

const unit = (x: number) => (Number.isFinite(x) ? clamp(x) : 0)

/**
 * How loud running water is at (x, z), 0..1. Lakes and the sea are silent. A big river carries
 * further than a creek. Spring stage runs loudest, winter's low flow under the shore ice quietest.
 */
export function riverNear(x: number, z: number, season: Season) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0
  if (!region?.hasFreshwater(x - reach, z - reach, 2 * reach, 0)) return 0
  let level = 0
  const cell = surveyStep
  for (let u = Math.floor((x - reach) / cell) * cell; u <= x + reach; u += cell)
    for (let v = Math.floor((z - reach) / cell) * cell; v <= z + reach; v += cell) {
      if (freshwaterKind(u + cell / 2, v + cell / 2) !== 'stream') continue
      const dist = Math.hypot(Math.max(u - x, 0, x - (u + cell)), Math.max(v - z, 0, z - (v + cell)))
      // Catchment sets the size of the stream.
      const size = smooth(500, 60000, runoff(u + cell / 2, v + cell / 2, true)?.area ?? 0)
      level = Math.max(level, (0.6 + 0.4 * size) * (1 - smooth(0, 45 + (reach - 45) * size, dist)))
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
