import { Vector3 } from 'three'
import { altitude, bank, blend, clamp, noise, smooth } from '../land'

// Metres MSL, °C at sea level, wind components in world m/s. Precipitation,
// convection and coverage are fractions. Visibility is the 2% contrast range.
export const presets = {
  clear: {
    base: 1480,
    depth: 480,
    cover: 0.32,
    range: 7100,
    mist: 0.05,
    rain: 0,
    snow: 0,
    hail: 0,
    temp: 15,
    wx: 0,
    wz: 0,
    gust: 0,
    convection: 0,
  },
  overcast: {
    base: 970,
    depth: 520,
    cover: 0.93,
    range: 6000,
    mist: 0.17,
    rain: 0,
    snow: 0,
    hail: 0,
    temp: 8,
    wx: 3,
    wz: 2,
    gust: 1.6,
    convection: 0.2,
  },
  drizzle: {
    base: 135,
    depth: 470,
    cover: 0.95,
    range: 1450,
    mist: 0.47,
    rain: 0.26,
    snow: 0,
    hail: 0,
    temp: 4,
    wx: -2,
    wz: 3,
    gust: 2,
    convection: 0.12,
  },
  rain: {
    base: 260,
    depth: 1700,
    cover: 1,
    range: 620,
    mist: 0.42,
    rain: 1,
    snow: 0,
    hail: 0.44,
    temp: 9,
    wx: 6,
    wz: 8,
    gust: 6,
    convection: 1,
  },
  snow: {
    base: 100,
    depth: 870,
    cover: 1,
    range: 145,
    mist: 0.58,
    rain: 0,
    snow: 1,
    hail: 0,
    temp: -6,
    wx: -5,
    wz: 6,
    gust: 4,
    convection: 0.45,
  },
  freezingFog: {
    base: 18,
    depth: 116,
    cover: 0.99,
    range: 210,
    mist: 1,
    rain: 0,
    snow: 0,
    hail: 0,
    temp: -4,
    wx: 1,
    wz: 0.5,
    gust: 0.5,
    convection: 0,
  },
}
export type Preset = keyof typeof presets
export type Conditions = typeof presets.clear
type Position = { x: number; y: number; z: number }
const keys = Object.keys(presets.clear) as (keyof Conditions)[]

// Dimensionless airframe load per second. Supercooled droplets, not dry
// crystals, accrete. Cold dry air preserves ice, warm air melts it.
export function icingRate(temp: number, liquid: number, speed: number) {
  const supercooled = smooth(-28, -11, temp) * (1 - smooth(-2, 0, temp))
  return supercooled * clamp(liquid) * (0.0014 + 0.006 * clamp(speed / 35))
}

export function iceAfter(ice: number, rate: number, temp: number, dt: number) {
  return clamp(ice + dt * (rate - 0.009 * smooth(0, 8, temp)))
}

export const standardAltimeter = 29.92
export const staticPressurePa = (y: number, altimeterInHg = standardAltimeter) =>
  101_325 * (1 - 2.25577e-5 * Math.max(0, y)) ** 5.25588 * (altimeterInHg / standardAltimeter)

// Shared surface wind shear and cloud/mist visibility extinction so physics,
// Flight Service reports and windsocks agree at every elevation.
export const windShear = (y: number, h: number) =>
  0.5 + 0.5 * (1 - Math.exp(-h / 70)) + 0.27 * smooth(100, 1400, y)

const visibilitySample = () => ({ cloud: 0, above: 0, valley: 0, mist: 0, scud: 0, visibility: 0 })
export function surfaceVisibility(
  c: Conditions, x: number, y: number, z: number, driftX = 0, driftZ = 0, out = visibilitySample(),
) {
  const u = x - driftX,
    w = z - driftZ
  const cell = noise(u / 490, w / 490)
  const scud = noise(u / 114, w / 114)
  const base = c.base + (cell - 0.5) * Math.min(130, c.base * 0.42) + (scud - 0.5) * 24
  const top = base + c.depth
  const above = smooth(top - 45, top + 45, y)
  const cloud =
    smooth(base - 30, base + 30, y) * (1 - above) * smooth(0.43, 0.69, c.cover + 0.64 * (cell - 0.5))
  const valley = Math.exp(-Math.max(0, y) / 65)
  const mist = valley * (1 - smooth(0, 135, bank(x, z))) * c.mist
  const range = blend(c.range * (1 + 0.48 * (cell - 0.5)), 9200, above)
  out.cloud = cloud
  out.above = above
  out.valley = valley
  out.mist = mist
  out.scud = scud
  out.visibility = 1 / (1 / range + cloud / 76 + mist / 275)
  return out
}

const airSample = () => ({ cloud: 0, above: 0, rain: 0, snow: 0, liquid: 0, visibility: 0, temp: 0 })

export class Atmosphere {
  private readonly visibilitySample = visibilitySample()
  private readonly aircraftAir = airSample()
  get localRain() { return this.aircraftAir.rain }
  slip = 0
  readonly conditions = { ...presets.clear }
  private start = { ...presets.clear }
  private target = { ...presets.clear }
  altimeter = standardAltimeter
  private startAltimeter = standardAltimeter
  private targetAltimeter = standardAltimeter
  private advectionX = 0
  private advectionZ = 0
  private syncedDrift: { x: number; z: number } | null = null
  private elapsed = 0
  private duration = 0
  time = 0
  get driftX() {
    return this.syncedDrift ? this.syncedDrift.x : this.advectionX * 1.24 + this.time * 1.1
  }
  get driftZ() {
    return this.syncedDrift ? this.syncedDrift.z : this.advectionZ * 1.24 - this.time * 0.35
  }
  syncDrift(drift: { x: number; z: number } | null) {
    this.syncedDrift = drift ? { x: drift.x, z: drift.z } : null
  }
  icing = 0
  icingRate = 0
  wetness = 0
  slush = 0
  film = 0
  condensation = 0
  speed = 0
  readonly wind = new Vector3()

  // Console and stage presets hold even as the career clock advances.
  // Setting 'auto' releases the override on the next director sample.
  private manual = false
  private temperatureBias = 0
  setTemperatureBias(bias: number) {
    const delta = bias - this.temperatureBias
    this.temperatureBias = bias
    this.conditions.temp += delta
    this.start.temp += delta
    this.target = { ...this.target, temp: this.target.temp + delta }
  }
  automatic(locked: boolean) {
    return !locked && !this.manual
  }
  snapshotMode() {
    return {
      manual: this.manual,
      temperatureBias: this.temperatureBias,
      conditions: { ...this.conditions },
      start: { ...this.start },
      target: { ...this.target },
      altimeter: this.altimeter,
      startAltimeter: this.startAltimeter,
      targetAltimeter: this.targetAltimeter,
      elapsed: this.elapsed,
      duration: this.duration,
      syncedDrift: this.syncedDrift ? { ...this.syncedDrift } : null,
    }
  }
  restoreMode(saved: ReturnType<Atmosphere['snapshotMode']>) {
    this.manual = saved.manual
    this.syncedDrift = saved.syncedDrift ? { ...saved.syncedDrift } : null
    if (saved.manual) {
      Object.assign(this.conditions, saved.conditions)
      this.start = { ...saved.start }
      this.target = { ...saved.target }
      this.altimeter = saved.altimeter
      this.startAltimeter = saved.startAltimeter
      this.targetAltimeter = saved.targetAltimeter
      this.elapsed = saved.elapsed
      this.duration = saved.duration
      const bias = this.temperatureBias
      this.temperatureBias = saved.temperatureBias
      this.setTemperatureBias(bias)
    }
  }
  pressureAt(y: number) {
    return staticPressurePa(y, this.altimeter)
  }
  set(next: Preset | 'auto' | Partial<Conditions>, seconds = 120) {
    if (next !== 'auto') {
      const preset = typeof next === 'string' ? presets[next] : next
      this.transition(preset?.temp !== undefined && this.temperatureBias
        ? { ...preset, temp: preset.temp + this.temperatureBias } : next, seconds, standardAltimeter)
    }
    this.manual = next !== 'auto'
  }
  followFront(
    next: Conditions,
    locked: boolean,
    seconds: number,
    altimeterInHg = standardAltimeter,
    drift?: { x: number; z: number },
  ) {
    if (this.automatic(locked)) {
      this.transition(next, seconds, altimeterInHg)
      if (drift) this.syncDrift(drift)
    }
  }
  private transition(next: Preset | Partial<Conditions>, seconds: number, altimeterInHg = standardAltimeter) {
    const target = typeof next === 'string' ? presets[next] : { ...this.conditions, ...next }
    if (
      !target ||
      !Number.isFinite(seconds) ||
      !Number.isFinite(altimeterInHg) ||
      altimeterInHg <= 0 ||
      !keys.every((k) => Number.isFinite(target[k])) ||
      target.range <= 0 ||
      target.depth <= 0 ||
      target.base < 0
    )
      throw new RangeError('Invalid weather conditions')
    this.start = { ...this.conditions }
    this.target = target
    this.startAltimeter = this.altimeter
    this.targetAltimeter = altimeterInHg
    this.elapsed = 0
    this.duration = Math.max(0, seconds)
    if (!this.duration) {
      Object.assign(this.conditions, this.target)
      this.altimeter = this.targetAltimeter
    }
  }

  // The gusts' place in time and what the airframe has picked up, so neither jumps on a reload.
  carry() {
    const { time, advectionX, advectionZ, icing, wetness, slush, film, condensation } = this
    return { time, advectionX, advectionZ, icing, wetness, slush, film, condensation }
  }
  resume(carried: Partial<ReturnType<Atmosphere['carry']>>) {
    for (const k of Object.keys(this.carry()) as (keyof ReturnType<Atmosphere['carry']>)[])
      if (Number.isFinite(carried[k])) this[k] = carried[k]!
  }

  resetAircraft() {
    this.slip = this.aircraftAir.rain = 0
    this.icing = this.icingRate = this.slush = this.film = this.condensation = 0
  }

  // Sample a continuous, advecting field. Turbulent energy decays away
  // from the surface except in the lee of high ground and in rising cells.
  windAt(x: number, y: number, z: number, t = this.time, out = new Vector3()) {
    const c = this.conditions
    const v = Math.hypot(c.wx, c.wz)
    if (!v && !c.gust && !c.convection) return out.set(0, 0, 0)
    const ground = Math.max(0, altitude(x, z))
    const h = Math.max(0, y - ground)
    const dx = c.wx / Math.max(1, v),
      dz = c.wz / Math.max(1, v)
    const upstream = altitude(x - 220 * dx, z - 220 * dz)
    const slope = clamp((ground - upstream) / 220, -0.7, 0.7)
    const lee = smooth(12, 100, upstream - ground) * Math.exp(-h / 430)
    const shear = windShear(y, h)
    // The integrated drift prevents phase jumps as a front changes direction.
    const u = x - this.advectionX - c.wx * (t - this.time)
    const w = z - this.advectionZ - c.wz * (t - this.time)
    const gust = noise(u / 114 + t * 0.12, w / 114 + y / 180) * 2 - 1
    const eddy = (offset: number) =>
      noise(u / 21 + y / 29 + offset, w / 21 + t * 0.7) +
      0.43 * noise(w / 7 - t * 1.3, u / 7 - y / 12 + offset) -
      0.715
    const rough = c.gust * (0.23 + 0.8 * Math.exp(-h / 65) + lee)
    const thermal = (noise(u / 180, w / 180 + t * 0.04) - 0.46) * 7 * c.convection
    const wave = slope * v * 0.59 * Math.exp(-h / 530) + lee * v * 0.24 * Math.sin(y / 61 + t * 0.32)
    return out.set(
      shear * c.wx + c.gust * gust * dx + rough * eddy(3),
      (wave + thermal + rough * eddy(7)) * smooth(0, 17, h),
      shear * c.wz + c.gust * gust * dz + rough * eddy(11),
    )
  }

  sample({ x, y, z }: Position, out = airSample()) {
    const c = this.conditions
    const { cloud, above, valley, mist, scud, visibility } = surfaceVisibility(
      c, x, y, z, this.driftX, this.driftZ, this.visibilitySample,
    )
    const shower = (1 - above) * (0.72 + 0.28 * scud)
    const rain = c.rain * shower,
      snow = c.snow * shower
    const liquid = Math.max(cloud, rain, (1 - above) * Math.max(mist, c.mist ** 4 * valley), snow * 0.13)
    out.cloud = cloud
    out.above = above
    out.rain = rain
    out.snow = snow
    out.liquid = liquid
    out.visibility = visibility
    out.temp = c.temp - 0.0065 * y
    return out
  }

  advance(dt: number, plane: Position & { speed: number; slip?: number }) {
    const c = this.conditions
    if (this.elapsed < this.duration) {
      this.elapsed = Math.min(this.duration, this.elapsed + dt)
      const f = smooth(0, this.duration, this.elapsed)
      for (const key of keys) c[key] = blend(this.start[key], this.target[key], f)
      this.altimeter = blend(this.startAltimeter, this.targetAltimeter, f)
    }
    this.time += dt
    this.advectionX += c.wx * dt
    this.advectionZ += c.wz * dt
    this.speed = plane.speed
    this.slip = plane.slip ?? 0
    this.windAt(plane.x, plane.y, plane.z, this.time, this.wind)
    const { temp, liquid, rain, snow } = this.sample(plane, this.aircraftAir)
    this.icingRate = icingRate(temp, liquid, plane.speed)
    this.icing = iceAfter(this.icing, this.icingRate, temp, dt)
    const follow = (a: number, b: number, rise: number, fall: number) =>
      blend(a, b, 1 - Math.exp(-dt / (a < b ? rise : fall)))
    this.wetness = follow(this.wetness, c.rain, 9, 150)
    this.film = follow(this.film, rain, 1.4, 8)
    this.slush = follow(this.slush, snow, 13, temp > 0 ? 22 : 105)
    this.condensation = follow(this.condensation, liquid * (1 - smooth(-3, 10, temp)), 11, 31)
  }
}
