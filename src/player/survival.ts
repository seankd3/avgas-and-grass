// The pilot's body against the weather: a heat balance, not a meter. Metabolism (and shivering)
// makes heat; it leaves through the clothing by the air's temperature and the wind, faster when the
// clothing is wet, much faster through cold water, and by evaporation off wet cloth. Radiant heat
// from a stove or heater, or the warm cabin air, puts it back. Nothing is drawn as a bar: the shiver,
// the breath and the frost at the edge of sight come from these numbers (see cues()).
// Headless and pure.

export type Survival = {
  /** How soaked the clothing is, 0 dry to 1 wet through. */
  readonly wetness: number
  /** How cold the pilot feels, 0 comfortable to 1 numb, from the heat being lost and the core. */
  readonly chill: number
  /** Core body temperature, °C. */
  readonly coreTempC: number
}

/** What the pilot's body is exposed to this moment. */
export type Exposure = {
  /** The air around the body: the weather's, or a shelter's or the cabin's, °C. */
  readonly airTempC: number
  /** Wind on the body, m/s (0 indoors). */
  readonly windMs: number
  /** Rain and snow falling on the pilot, 0 to 1 (0 under a roof). */
  readonly rain: number
  readonly snow: number
  /** How much of the body is in water, 0 dry to 1 (waist deep is about 0.5). */
  readonly immersion: number
  readonly waterTempC: number
  /** Radiant heat on the body from hot things (stoves, heaters, the sun), W/m². */
  readonly radiantWm2: number
  /** How hard the pilot is working, 0 standing to 1 hard walking. */
  readonly activity: number
}

export const body = {
  areaM2: 1.8, // DuBois surface area of an adult
  heatCapacityJK: 75 * 3490, // 75 kg at 3.49 kJ/(kg·K)
  skinC: 33,
  restW: 105, // standing, at rest
  workW: 260, // extra for hard walking with a load
  shiverW: 260, // most shivering adds (Tikuisis et al.: up to about 2.5× resting)
  clo: 1.6, // insulated coverall over wool (1 clo = 0.155 m²·K/W)
  wetInsulation: 0.3, // soaked through, clothing keeps about 30 % of its insulation
  radiantAreaM2: 0.6, // the body's projected area facing a heat source
  nominalC: 37,
} as const

export const fresh = (): Survival => ({ wetness: 0, chill: 0, coreTempC: body.nominalC })

export const sheltered = (airTempC: number): Exposure => ({
  airTempC, windMs: 0, rain: 0, snow: 0, immersion: 0, waterTempC: airTempC, radiantWm2: 0, activity: 0,
})

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** The heat flows on the body right now, W (positive warms it). */
export function heatFlows(s: Survival, e: Exposure) {
  const shiver = body.shiverW * clamp((36.8 - s.coreTempC) / 1.6)
  const metabolic = body.restW + body.workW * clamp(e.activity) + shiver
  const rCloth = 0.155 * body.clo * (1 - (1 - body.wetInsulation) * clamp(s.wetness))
  const hAir = 3.1 + 8.3 * Math.sqrt(Math.max(0, e.windMs)) + 4.7
  const dry = (body.areaM2 * (body.skinC - e.airTempC)) / (rCloth + 1 / hAir)
  // Water against the skin through wet cloth, about 40 W/(m²·K) where it touches.
  const water = clamp(e.immersion) * body.areaM2 * 40 * (body.skinC - e.waterTempC)
  // Wet cloth evaporating: more in dry moving air, little in deep cold.
  const evaporation = clamp(s.wetness) * 120 * clamp((e.airTempC + 15) / 30, 0.15, 1.5) * (1 + 0.15 * Math.min(10, Math.max(0, e.windMs)))
  const breathing = 0.0014 * metabolic * (34 - e.airTempC)
  const radiant = Math.max(0, e.radiantWm2) * body.radiantAreaM2
  return { metabolic, shiver, dry, water, evaporation, breathing, radiant, net: metabolic + radiant - dry - water - evaporation - breathing }
}

/** Advance the body by dt seconds. */
export function stepSurvival(s: Survival, e: Exposure, dt: number): Survival {
  if (!(dt > 0)) return s
  const h = Math.min(dt, 5)
  const f = heatFlows(s, e)
  let core = s.coreTempC + (f.net * h) / body.heatCapacityJK
  // Warm enough, the body sheds the surplus (sweat, flushed skin) and settles back to normal.
  if (core > body.nominalC) core = Math.max(body.nominalC, Math.min(core, 37.4) - (h / 600) * (core - body.nominalC))
  core = clamp(core, 25, 39)
  // Wetting: rain soaks through in minutes, wading in seconds; wet snow melts in only above freezing.
  const wetting = 0.0025 * clamp(e.rain) + 0.0006 * clamp(e.snow) * (e.airTempC > -1 ? 1 : 0.25) + 0.08 * clamp(e.immersion)
  // Drying: body heat alone is slow; warm air, wind and radiant heat drive it.
  const drying = 0.00003 + 0.000012 * Math.max(0, e.airTempC) + 0.0000045 * Math.max(0, e.radiantWm2) +
    0.000006 * Math.min(10, Math.max(0, e.windMs)) * clamp((e.airTempC + 5) / 20)
  const wetness = clamp(s.wetness + (wetting - (wetting > 0.0005 ? 0 : drying * clamp(s.wetness * 4))) * h)
  // Chill: the heat being lost beyond what metabolism makes, and the core falling, felt over seconds.
  const deficit = f.dry + f.water + f.evaporation + f.breathing - (f.metabolic - f.shiver) - f.radiant
  const target = Math.max(clamp(deficit / 380), clamp((36.9 - core) / 2.4))
  const chill = clamp(s.chill + (target - s.chill) * (1 - Math.exp(-h / (target > s.chill ? 12 : 20))))
  return { wetness, chill, coreTempC: core }
}

/** What the body shows: a shiver, visible breath, frost at the edge of sight, steam off drying cloth. */
export function cues(s: Survival, e: Pick<Exposure, 'airTempC' | 'radiantWm2'>) {
  const shiver = Math.max(smooth(0.35, 0.9, s.chill), smooth(36.6, 35.2, s.coreTempC))
  const breath = smooth(8, -12, e.airTempC) * (0.55 + 0.45 * s.chill)
  const frost = Math.max(smooth(0.72, 1, s.chill), smooth(35.6, 34, s.coreTempC))
  // Wet cloth beside real heat steams as it dries.
  const steam = s.wetness > 0.05 && e.radiantWm2 > 60 ? clamp(s.wetness * 2) * smooth(60, 300, e.radiantWm2) : 0
  return { shiver, breath, frost, steam }
}

export function readSurvival(v: unknown): Survival | undefined {
  if (typeof v !== 'object' || v === null) return
  const o = v as Record<string, unknown>
  const ok = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi
  if (!ok(o.wetness, 0, 1) || !ok(o.chill, 0, 1) || !ok(o.coreTempC, 25, 39)) return
  return { wetness: o.wetness, chill: o.chill, coreTempC: o.coreTempC }
}
