import type { Season } from '../wilderness/seasons'

const STANDARD_GRAVITY = 9.80665

/** Where lying snow starts in an ordinary autumn, m: the terrain's snow edge (src/env/alpine/material.ts), moved by the season. */
export const SNOWLINE_M = 900
/** Snow a storm at full strength lays on a flat roof or rack, m. */
const STORM_DEPTH_M = 1.2
/** The lying snowpack above the snowline: water equivalent per metre of height, and the most it holds, m. */
const PACK_SWE_PER_M = 0.00075
const PACK_SWE_MAX_M = 0.5

/**
 * Density of newly fallen snow, kg/m³: about 70 for dry powder in hard cold, rising steeply near the
 * thaw to 300 for wet, heavy snow (the shape of Hedstrom & Pomeroy 1998, run up to wet-snow densities).
 */
export const freshSnowDensity = (tempC: number) => Math.min(300, 70 + 230 * Math.exp(Math.min(0, tempC) / 2.5))

/**
 * Snow load on a build, Pa: what the storm falling now lays on it (snowfall 0–1, as the weather
 * front gives it, at its density in the air temperature there), on top of the lying snowpack where
 * the build stands above the season's snowline.
 */
export function snowLoadPa(at: { snow?: number; tempC: number; y: number }, season: Pick<Season, 'snowlineShiftM'>) {
  const falling = Number.isFinite(at.snow) ? Math.min(1, Math.max(0, at.snow!)) : 0
  const storm = falling * STORM_DEPTH_M * freshSnowDensity(at.tempC)
  const above = Math.max(0, at.y - (SNOWLINE_M + season.snowlineShiftM))
  const pack = 1000 * Math.min(PACK_SWE_MAX_M, PACK_SWE_PER_M * above)
  return STANDARD_GRAVITY * (storm + pack)
}
