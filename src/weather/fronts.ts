import { presets, surfaceVisibility, upwindRise, windShear, type Preset, type Conditions } from './atmosphere'

export type FrontCue = { cue: 'storm' | 'freeze'; start: number; until: number }
export type Station = { x: number; z: number; y: number }
export type Observation = ReturnType<typeof sampleFront>
export type Observe = (station: Station, minutes: number) => Observation

const clamp = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }
const wave = (phase: number) => (0.5 + 0.5 * Math.cos(2 * Math.PI * phase)) ** 4

// World distances are compressed. Three independent pressure troughs travel
// inland (-z), east across the divide (+x), and down the valley (+z).
// Broad cross-track envelopes keep the corridors overlapping at their edges.
function field(seed: number, t: number, x: number, z: number, cue?: FrontCue) {
  const gulf = wave((t + z / 110 - x / 390) / 510 + Math.imul(seed, 1597334677) / 2 ** 32)
    * clamp(0.84 + z / 40000)
  const divide = wave((t - x / 90 + z / 520) / 670 + Math.imul(seed, 747796405) / 2 ** 32)
    * clamp(0.78 - x / 55000 - z / 65000)
  const valley = wave((t - z / 85 - x / 600) / 790 + Math.imul(seed, 1103515245) / 2 ** 32)
    * clamp(0.68 - z / 34000)
  // Rise over the original 150 / 240 real seconds at 6x, then clear gradually.
  const forced = cue ? clamp(Math.min((t - cue.start) / (cue.cue === 'freeze' ? 24 : 15), (cue.until - t) / 15)) : 0
  const intensity = 1 - (1 - gulf) * (1 - divide) * (1 - valley) * (1 - forced)
  return { gulf, divide, valley, forced, intensity }
}

// Where the clouds stand at the start of a session. From there the wind carries them.
export const cloudOrigin = (seed: number, minutes: number) => {
  const day = Math.imul(seed ^ Math.floor(minutes / 1440), 2246822519)
  return { x: (day >>> 8) % 10085, z: (Math.imul(day, 3266489917) >>> 8) % 10085 }
}

/** The air over a place. The weather map, the flight, the forecast and the radio all start here. */
export function frontConditions(seed: number, minutes: number, x: number, z: number, elevationM: number,
  cue: FrontCue | undefined, temperatureBias: number, out: Conditions) {
  const { gulf, divide, valley, forced, intensity: f } = field(seed, minutes, x, z, cue)
  const temp = (13 - 5 * gulf - 7 * divide - 16 * valley) * (1 - forced) - (cue?.cue === 'freeze' ? 12 : 5) * forced + temperatureBias
  const precip = clamp((f - 0.48) / 0.52)
  const ice = clamp((2 - temp + 0.0065 * elevationM) / 3)
  out.base = 1740 - 1630 * f
  out.depth = frontDepth.at0 + frontDepth.perBase * out.base
  out.cover = 0.28 + 0.72 * f
  out.range = 7600 - 7150 * f
  out.mist = 0.03 + 0.38 * f * f
  out.rain = precip * (1 - ice)
  out.snow = precip * ice
  out.hail = 0.32 * gulf * precip * (1 - ice)
  out.temp = temp
  out.wx = 1 + 8 * divide - 4 * valley + 4 * gulf - 5 * forced
  out.wz = 0.5 - 8 * gulf + 7 * valley + 2 * divide + 6 * forced
  out.gust = 0.4 + 5 * f
  out.convection = 0.72 * gulf + 0.2 * divide
  // High ice runs ahead of a front: streaks first, then a sheet with a ring round the sun.
  const ahead = field(seed, minutes + 90, x, z, cue).intensity
  out.cirrus = smooth(0.1, 0.7, ahead - f) * (1 - smooth(0.4, 0.62, f))
  return out
}
// Lower decks are thicker: 480 m in fair weather and 1,540 m in the heart of a front.
export const frontDepth = { at0: 480 + (1060 / 1630) * 1740, perBase: -1060 / 1630 }

// Cloud deck in MSL for the renderer; surface wind, cloud-extinguished visibility,
// ceiling and temperature at station elevation for pilots and windsocks.
export function sampleFront(seed: number, minutes: number, x: number, z: number, elevationM: number,
  cue?: FrontCue, fixed?: Conditions, nextCue: FrontCue | undefined = cue, temperatureBias = 0,
  drift = cloudOrigin(seed, minutes), pooling?: (conditions: Conditions) => number) {
  const f = field(seed, minutes, x, z, cue).intensity
  const delta = fixed ? 0 : field(seed, minutes + 60, x, z, nextCue).intensity - f
  const trend: 'improving' | 'steady' | 'deteriorating' = delta > 0.08 ? 'deteriorating' : delta < -0.08 ? 'improving' : 'steady'
  const c = fixed ?? frontConditions(seed, minutes, x, z, elevationM, cue, temperatureBias, { ...presets.clear })
  const temperatureC = c.temp - 0.0065 * elevationM
  const speed = Math.max(1, Math.hypot(c.wx, c.wz))
  const shear = windShear(elevationM + 4, 4, upwindRise(x, elevationM, z, c.wx / speed, c.wz / speed))
  const { visibility } = surfaceVisibility(c, x, elevationM + 2, z, drift.x, drift.z, undefined, pooling?.(c))
  const preset: Preset = c.mist > 0.9 && c.temp < 0 ? 'freezingFog' : c.snow > c.rain ? 'snow' : c.rain > 0.5 ? 'rain' :
    c.rain > 0 ? 'drizzle' : c.cover > 0.55 ? 'overcast' : 'clear'
  return {
    conditions: c, drift, ceilingM: Math.max(0, c.base - elevationM), visibilityM: visibility,
    cover: c.cover, rain: c.rain, snow: c.snow, temperatureC,
    windX: shear * c.wx, windZ: shear * c.wz, gusts: c.gust, altimeterInHg: fixed ? 29.92 : 30.15 - 0.81 * f,
    icingRisk: clamp(-temperatureC / 2) * clamp((temperatureC + 28) / 17) * Math.max(c.rain, c.cover * (fixed ? c.mist : f)),
    preset, trend,
  }
}
