// The pilot's body against the weather: a heat balance, not a meter. Metabolism (and shivering)
// makes heat; it leaves through the clothing by the air's temperature and the wind, faster when the
// clothing is wet, much faster through cold water, and by evaporation off wet cloth. Radiant heat
// from a stove or heater, or the warm cabin air, puts it back. Hard work winds the pilot, and the
// heart and lungs keep working (and warming) for a while after. Nothing is drawn as a bar: the
// shiver, the breath, the heavy legs, the drifting sight and the frost at the edge of sight come
// from these numbers (see cues()). Headless and pure.

export type Survival = {
  /** How soaked the clothing is, 0 dry to 1 wet through. */
  readonly wetness: number
  /** How cold the pilot feels, 0 comfortable to 1 numb, from the heat being lost and the core. */
  readonly chill: number
  /** Core body temperature, °C. */
  readonly coreTempC: number
  /** How winded the pilot is, 0 rested to 1 spent: hard work builds it, rest pays it back. */
  readonly exertion: number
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
  /** How hard the pilot is working: 0 standing, 1 walking briskly on the flat, up to 2 hauling a
   * load uphill or wading (see effort()). */
  readonly activity: number
}

export const body = {
  areaM2: 1.8, // DuBois surface area of an adult
  heatCapacityJK: 75 * 3490, // 75 kg at 3.49 kJ/(kg·K)
  skinC: 33,
  restW: 105, // standing, at rest
  workW: 260, // extra for brisk walking; twice that hauling a load uphill or wading
  afterW: 90, // still burned while winded, after the work stops (excess post-exercise oxygen uptake)
  shiverW: 260, // most shivering adds (Tikuisis et al.: up to about 2.5× resting)
  clo: 1.6, // insulated coverall over wool (1 clo = 0.155 m²·K/W)
  wetInsulation: 0.3, // soaked through, clothing keeps about 30 % of its insulation
  radiantAreaM2: 0.6, // the body's projected area facing a heat source
  nominalC: 37,
  hypothermicC: 34.8, // below this the cold starts doing lasting harm
} as const

export const fresh = (): Survival => ({ wetness: 0, chill: 0, coreTempC: body.nominalC, exertion: 0 })

export const sheltered = (airTempC: number): Exposure => ({
  airTempC, windMs: 0, rain: 0, snow: 0, immersion: 0, waterTempC: airTempC, radiantWm2: 0, activity: 0,
})

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const finite = (v: number | undefined, fallback: number) => (Number.isFinite(v) ? (v as number) : fallback)

// The body as stepped: a field that is not a real number reads as a rested, dry, normal body's.
function sound(s: Survival): Survival {
  return {
    wetness: clamp(finite(s.wetness, 0)),
    chill: clamp(finite(s.chill, 0)),
    coreTempC: clamp(finite(s.coreTempC, body.nominalC), 25, 39),
    exertion: clamp(finite(s.exertion, 0)),
  }
}
// The exposure with nonsense read as nothing: no wind, wet, heat or work, and the water at the air's
// temperature. Without a real air temperature there is nothing to go on.
function plain(e: Exposure): Exposure | undefined {
  if (!Number.isFinite(e.airTempC)) return
  const n = (v: number) => Math.max(0, finite(v, 0))
  return {
    airTempC: e.airTempC,
    windMs: n(e.windMs),
    rain: clamp(n(e.rain)),
    snow: clamp(n(e.snow)),
    immersion: clamp(n(e.immersion)),
    waterTempC: finite(e.waterTempC, e.airTempC),
    radiantWm2: n(e.radiantWm2),
    activity: clamp(n(e.activity), 0, 2),
  }
}

/**
 * How hard getting about is, as an Exposure's activity: `pace` is the speed over a brisk walk (1;
 * about 1.6 running), `loadKg` what is in the arms, `grade` the rise over the run climbed, and
 * `immersion` how deep the water waded through. Pandolf's load-carriage cost, simplified: the
 * climb and the water multiply the walking, and a load costs even standing still.
 */
export function effort(pace: number, loadKg = 0, grade = 0, immersion = 0): number {
  const v = clamp(finite(pace, 0), 0, 1.8)
  const load = clamp(finite(loadKg, 0), 0, 60) / 40
  const climb = 3.5 * clamp(finite(grade, 0), 0, 0.6) // a 10 % grade is about a third more work
  const wade = 2 * clamp(finite(immersion, 0)) // waist deep (0.5) doubles it
  return clamp(v * (1 + climb + wade) + load * (0.3 + 0.8 * v), 0, 2)
}

/** The heat flows on the body right now, W (positive warms it). */
export function heatFlows(s: Survival, exposure: Exposure) {
  const e = plain(exposure)
  if (!e) return { metabolic: 0, shiver: 0, dry: 0, water: 0, evaporation: 0, breathing: 0, radiant: 0, net: 0 }
  const b = sound(s)
  const shiver = body.shiverW * clamp((36.8 - b.coreTempC) / 1.6)
  // The work, the heart and lungs still paying back the last of it, and the shivering.
  const metabolic = body.restW + body.workW * e.activity + body.afterW * b.exertion + shiver
  const rCloth = 0.155 * body.clo * (1 - (1 - body.wetInsulation) * b.wetness)
  const hAir = 3.1 + 8.3 * Math.sqrt(e.windMs) + 4.7
  const dry = (body.areaM2 * (body.skinC - e.airTempC)) / (rCloth + 1 / hAir)
  // Water against the skin through wet cloth, about 40 W/(m²·K) where it touches.
  const water = e.immersion * body.areaM2 * 40 * (body.skinC - e.waterTempC)
  // Wet cloth evaporating: more in dry moving air, little in deep cold.
  const evaporation = b.wetness * 120 * clamp((e.airTempC + 15) / 30, 0.15, 1.5) * (1 + 0.15 * Math.min(10, e.windMs))
  const breathing = 0.0014 * metabolic * (34 - e.airTempC)
  const radiant = e.radiantWm2 * body.radiantAreaM2
  return { metabolic, shiver, dry, water, evaporation, breathing, radiant, net: metabolic + radiant - dry - water - evaporation - breathing }
}

/** Advance the body by dt seconds. */
export function stepSurvival(s: Survival, exposure: Exposure, dt: number): Survival {
  const e = plain(exposure)
  if (!(dt > 0) || !Number.isFinite(dt) || !e) return s
  const b = sound(s)
  const h = Math.min(dt, 5)
  const f = heatFlows(b, e)
  let core = b.coreTempC + (f.net * h) / body.heatCapacityJK
  // Warm enough, the body sheds the surplus (sweat, flushed skin) and settles back to normal.
  if (core > body.nominalC) core = Math.max(body.nominalC, Math.min(core, 37.4) - (h / 600) * (core - body.nominalC))
  core = clamp(core, 25, 39)
  // Wetting: rain soaks through in minutes, wading in seconds; wet snow melts in only above freezing.
  const wetting = 0.0025 * e.rain + 0.0006 * e.snow * (e.airTempC > -1 ? 1 : 0.25) + 0.08 * e.immersion
  // Drying: body heat alone is slow; warm air, wind and radiant heat drive it.
  const drying = 0.00003 + 0.000012 * Math.max(0, e.airTempC) + 0.0000045 * e.radiantWm2 +
    0.000006 * Math.min(10, e.windMs) * clamp((e.airTempC + 5) / 20)
  const wetness = clamp(b.wetness + (wetting - (wetting > 0.0005 ? 0 : drying * clamp(b.wetness * 4))) * h)
  // Chill: the heat being lost beyond what metabolism makes, and the core falling, felt over seconds.
  const deficit = f.dry + f.water + f.evaporation + f.breathing - (f.metabolic - f.shiver) - f.radiant
  const target = Math.max(clamp(deficit / 380), clamp((36.9 - core) / 2.4))
  const chill = clamp(b.chill + (target - b.chill) * (1 - Math.exp(-h / (target > b.chill ? 12 : 20))))
  // Exertion: a brisk walk on the flat is sustainable; running, hauling, climbing and wading wind the
  // pilot over half a minute or so. Resting pays it back over about twenty seconds, slower when the
  // body is fighting the cold.
  const winding = clamp((e.activity - 0.7) / 1.0)
  const slow = 1 + 1.5 * b.chill + 2 * clamp((36 - core) / 1.5)
  const exertion = clamp(b.exertion + (winding - b.exertion) * (1 - Math.exp(-h / (winding > b.exertion ? 30 : 20 * slow))))
  return { wetness, chill, coreTempC: core, exertion }
}

/**
 * What the body shows, all of it physical: a shiver; the breath, its pace and how hard it heaves;
 * frost at the edge of sight; steam off drying cloth; a tremor in cold hands, the stiffness of numb
 * fingers, how winded the pilot is, and what that leaves of the legs (`pace`, the walking speed
 * kept, and `sprint`, how much of a run is left). A warm, rested pilot shows none of it: pace and
 * sprint are 1, and the rest 0 above freezing.
 */
export function cues(s: Survival, e: Pick<Exposure, 'airTempC' | 'radiantWm2'> & { readonly activity?: number }) {
  const b = sound(s)
  const air = finite(e.airTempC, 20)
  const radiant = Math.max(0, finite(e.radiantWm2, 0))
  const activity = clamp(finite(e.activity, 0), 0, 2)
  const shiver = Math.max(smooth(0.35, 0.9, b.chill), smooth(36.6, 35.2, b.coreTempC))
  // Each breath is deeper with the work and the debt from it.
  const heave = clamp(Math.max(b.exertion, 0.4 * activity))
  const breath = smooth(8, -12, air) * (0.55 + 0.45 * Math.max(b.chill, heave))
  // Breaths a minute: 16 at rest, near 40 spent; deep hypothermia slows it.
  const breathRate = (16 + 6 * clamp(activity) + 22 * b.exertion) * (1 - 0.35 * smooth(34, 31, b.coreTempC))
  const frost = Math.max(smooth(0.72, 1, b.chill), smooth(35.6, 34, b.coreTempC))
  // Wet cloth beside real heat steams as it dries.
  const steam = b.wetness > 0.05 && radiant > 60 ? clamp(b.wetness * 2) * smooth(60, 300, radiant) : 0
  // Cold hands tremble before the body shivers, sooner when wet; numb fingers come later.
  const tremor = Math.max(smooth(0.3, 0.85, b.chill + 0.15 * b.wetness), smooth(36.5, 35, b.coreTempC))
  const stiffness = Math.max(smooth(0.55, 1, b.chill), smooth(35.8, 33.5, b.coreTempC))
  const winded = smooth(0.45, 0.95, b.exertion)
  // Heavy legs: winded, numb, and in deep hypothermia clumsy and slow. Never a stop.
  const pace = 1 - 0.18 * winded - 0.08 * stiffness - 0.22 * smooth(35.5, 33, b.coreTempC)
  const sprint = (1 - winded) * (1 - smooth(35.8, 34.5, b.coreTempC))
  return { shiver, breath, breathRate, heave, frost, steam, tremor, stiffness, winded, pace, sprint }
}
export type Cues = ReturnType<typeof cues>
/** The cues of a warm, rested body. */
export const rested = (): Cues => cues(fresh(), { airTempC: 20, radiantWm2: 0 })

/** Out of the wind and the wet, and warmed: 0 in the open or in water, 1 in a heated cabin or beside a stove. */
export function warmth(
  e: Pick<Exposure, 'airTempC' | 'windMs' | 'rain' | 'snow' | 'radiantWm2'> & { immersion?: number },
): number {
  if (!Number.isFinite(e.airTempC)) return 0
  const roofed =
    finite(e.windMs, Infinity) < 0.6 &&
    !(finite(e.rain, 1) > 0.01) &&
    !(finite(e.snow, 1) > 0.01) &&
    !(finite(e.immersion ?? 0, 1) > 0.01)
  return roofed ? Math.max(smooth(10, 20, e.airTempC), smooth(60, 200, finite(e.radiantWm2, 0))) : 0
}

/**
 * Health lost each second to deep hypothermia: none above body.hypothermicC, or in warm shelter,
 * where rewarming has begun; then more the further the core has fallen.
 */
export function coldHarm(s: Survival, e: Parameters<typeof warmth>[0]): number {
  const core = sound(s).coreTempC
  if (core >= body.hypothermicC || warmth(e) >= 0.5) return 0
  return 0.12 + 0.45 * (body.hypothermicC - core)
}

/**
 * How fast wounds mend, for health's recover(): 1 for a comfortable pilot, slower chilled, wet or
 * hypothermic, and up to 1.6 warm and dry in a heated cabin or shelter.
 */
export function healing(s: Survival, e: Parameters<typeof warmth>[0]): number {
  const b = sound(s)
  const cold = (1 - 0.6 * b.chill) * (1 - 0.3 * b.wetness) * (b.coreTempC < body.hypothermicC ? 0.3 : 1)
  return cold * (1 + 0.6 * warmth(e) * (1 - b.wetness) * (1 - b.chill))
}

/** A saved body, or undefined if it is not one. Saves from before exertion read as rested. */
export function readSurvival(v: unknown): Survival | undefined {
  if (typeof v !== 'object' || v === null) return
  const o = v as Record<string, unknown>
  const ok = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi
  if (!ok(o.wetness, 0, 1) || !ok(o.chill, 0, 1) || !ok(o.coreTempC, 25, 39)) return
  const exertion = o.exertion === undefined ? 0 : o.exertion
  if (!ok(exertion, 0, 1)) return
  return { wetness: o.wetness, chill: o.chill, coreTempC: o.coreTempC, exertion }
}
