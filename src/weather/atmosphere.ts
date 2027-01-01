import { Vector3, Vector4, type IUniform } from 'three'
import { bank, blend, clamp, noise, smooth } from '../land'
import type { Stations, SurfaceIce } from '../sim/icing'
import { cloudExtinction, immersion } from './cloudField'
import { fallLag, fallingShare, rainSpeed, snowSpeed } from './fall'
import { airFloor, flowSample, windShear } from './ridge'
import { localFlow } from './woodwind'
import { Thermals } from './thermals'
import { basinDensity, mistExtinction, valleyMist } from './valley'
import { Lightning } from './lightning'
import { Shelters } from './shelter'
import type { SoftLayers } from './soft'

// Metres MSL, °C at sea level, wind components in world m/s. Precipitation,
// convection, coverage and the high ice veil (cirrus) are fractions. Visibility is the 2% contrast range.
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
    cirrus: 0,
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
    cirrus: 0,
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
    cirrus: 0,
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
    cirrus: 0,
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
    cirrus: 0,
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
    cirrus: 0,
  },
}
export type Preset = keyof typeof presets
export type Conditions = typeof presets.clear
/** Fills `out` with the conditions of the air over a place. */
export type Regional = (x: number, z: number, elevationM: number, out: Conditions) => Conditions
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

export { windShear } from './ridge'

const visibilitySample = () => ({ cloud: 0, above: 0, valley: 0, mist: 0, visibility: 0 })
export function surfaceVisibility(
  c: Conditions, x: number, y: number, z: number, driftX = 0, driftZ = 0, out = visibilitySample(), pooling = 0,
) {
  const u = x - driftX,
    w = z - driftZ
  const cell = noise(u / 490, w / 490)
  const top = c.base + c.depth
  const above = smooth(top - 45, top + 45, y)
  // The cloud you can see is the cloud you are in.
  const cloud = immersion(cloudExtinction(c, x, y, z, driftX, driftZ))
  const valley = Math.exp(-Math.max(0, y) / 65)
  const mist = valley * (1 - smooth(0, 135, bank(x, z))) * c.mist
  const range = blend(c.range * (1 + 0.48 * (cell - 0.5)), 9200, above)
  out.cloud = cloud
  out.above = above
  out.valley = valley
  const local = pooling > 0 ? pooling * basinDensity(x, y, z, driftX, driftZ) : 0
  // Convert the bank's additional extinction to the same contrast range
  // as the low coastal mist, for both flight and station observations.
  const loss = local * mistExtinction / Math.log(50)
  out.mist = Math.max(mist, 275 * loss)
  out.visibility = 1 / (1 / range + cloud / 76 + mist / 275 + loss)
  return out
}

const icingStations = ['root', 'left', 'right', 'tail'] as const
const airSample = () => ({ cloud: 0, above: 0, rain: 0, snow: 0, liquid: 0, visibility: 0, temp: 0 })

export class Atmosphere {
  private readonly ridge = flowSample()
  private readonly thermals = new Thermals()
  constructor(private readonly solarDirection?: Vector3) {}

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
  /** How far the wind has carried the gusts, m. Plants bend to the same ones. */
  advectionX = 0
  advectionZ = 0
  /** How far the wind aloft has carried the clouds, m. */
  driftX = 0
  driftZ = 0
  private elapsed = 0
  private duration = 0
  time = 0
  /** The front anywhere in the region. Without it the weather here is the weather everywhere. */
  regional: () => Regional | undefined = () => undefined
  private bodyIce = 0
  readonly surfaceIce: SurfaceIce = { root: 0, left: 0, right: 0, tail: 0 }
  private readonly stationAir = airSample()
  get icing() { return this.bodyIce }
  // Setting one load explicitly (including a legacy save) coats the whole aircraft.
  set icing(value: number) {
    const ice = this.surfaceIce
    this.bodyIce = ice.root = ice.left = ice.right = ice.tail = clamp(value)
  }
  icingRate = 0
  pitotRate = 0
  wetness = 0
  slush = 0
  /** Snow lying on the ground, m, how soaked the soil is, and which way the snow has blown (src/fx/tracks/exposure.ts). */
  readonly lying = new Vector4()
  /** How crusted, wet and glazed that snow is, and how soaked the soil was when it froze, each 0 to 1. */
  readonly lain = new Vector4()
  film = 0
  condensation = 0
  /** Mud on the wheels and gear legs, on the belly and under the wings, on the windows and on the pilot's boots, 0 to 1 (src/fx/mud.ts). */
  mudWheels = 0
  mudBody = 0
  mudGlass = 0
  mudBoots = 0
  speed = 0
  readonly wind = new Vector3()
  readonly shelters = new Shelters()
  readonly lightning = new Lightning()
  /** Where snow in the air is drawn, once there is a picture to draw it over. */
  layers?: SoftLayers
  /** The map of surfaces that falling rain lands on, once there is a sky to rain from. */
  landing: Record<string, IUniform> = { wxRainMap: { value: null }, wxRainFrame: { value: new Vector4(0, 0, 0, 0) } }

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
    }
  }
  restoreMode(saved: ReturnType<Atmosphere['snapshotMode']>) {
    this.manual = saved.manual
    if (saved.manual) {
      Object.assign(this.conditions, saved.conditions)
      this.start = { ...presets.clear, ...saved.start }
      this.target = { ...presets.clear, ...saved.target }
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
  ) {
    if (this.automatic(locked)) this.transition(next, seconds, altimeterInHg)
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
  private airState() {
    const { time, advectionX, advectionZ, driftX, driftZ, icing, wetness, slush, film, condensation, mudWheels, mudBody, mudGlass, mudBoots } = this
    return { time, advectionX, advectionZ, driftX, driftZ, icing, wetness, slush, film, condensation, mudWheels, mudBody, mudGlass, mudBoots }
  }
  carry() {
    return { ...this.airState(), surfaceIce: { ...this.surfaceIce } }
  }
  resume(carried: Partial<ReturnType<Atmosphere['carry']>>) {
    const state = this.airState()
    for (const k of Object.keys(state) as (keyof typeof state)[])
      if (Number.isFinite(carried[k])) this[k] = carried[k]!
    for (const k of Object.keys(this.surfaceIce) as (keyof SurfaceIce)[]) {
      const saved = carried.surfaceIce?.[k]
      if (saved !== undefined && Number.isFinite(saved)) this.surfaceIce[k] = clamp(saved)
    }
  }

  resetAircraft() {
    this.slip = this.aircraftAir.rain = 0
    this.icing = this.icingRate = this.pitotRate = this.slush = this.film = this.condensation = 0
    this.mudWheels = this.mudBody = this.mudGlass = this.mudBoots = 0
  }

  pooling(c = this.conditions) {
    if (!this.solarDirection) return 0
    return valleyMist(this.solarDirection.y, c.mist, Math.max(this.wetness, this.lying.y), Math.hypot(c.wx, c.wz), c.cover)
  }

  // Sample a continuous, advecting field. Turbulent energy decays away
  // from the surface except in the lee of high ground and in rising cells.
  windAt(x: number, y: number, z: number, t = this.time, out = new Vector3()) {
    const c = this.conditions
    const v = Math.hypot(c.wx, c.wz)
    // Air tumbles inside cloud, gently in fair cumulus and hard in a storm cell.
    const cloud = immersion(cloudExtinction(c, x, y, z, this.driftX, this.driftZ))
    if (!v && !c.gust && !c.convection && !cloud && (!this.solarDirection || this.solarDirection.y <= .06)) return out.set(0, 0, 0)
    // Ridge flow must not change when a camera loads finer ground detail.
    const ground = airFloor(x, z)
    const h = Math.max(0, y - ground)
    const dx = c.wx / Math.max(1, v),
      dz = c.wz / Math.max(1, v)
    const lift = this.solarDirection ? this.thermals.sample(this, this.solarDirection, x, y, z, h, v, t) : 0
    if (!v && !c.gust && !c.convection && !cloud) return out.set(0, lift * smooth(0, 17, h), 0)
    const flow = localFlow(x, y, z, ground, c.wx, c.wz, this.ridge)
    // The integrated drift prevents phase jumps as a front changes direction.
    const u = x - this.advectionX - c.wx * (t - this.time)
    const w = z - this.advectionZ - c.wz * (t - this.time)
    const gust = (noise(u / 114, w / 114 + y / 180) * 2 - 1) * flow.through
    const eddy = (offset: number) =>
      noise(u / 21 + y / 29 + offset, w / 21 + t * 0.7) +
      0.43 * noise(w / 7 - t * 1.3, u / 7 - y / 12 + offset) -
      0.715
    const rough = c.gust * ((0.23 + 0.8 * Math.exp(-h / 65)) * flow.through + flow.lee) + cloud * (0.5 + 3 * c.convection)
    const convection = (noise(u / 180, w / 180 + t * 0.04) - 0.46) * 7 * c.convection
    return out.set(
      flow.x + c.gust * gust * dx + rough * eddy(3),
      (flow.y + convection + lift + rough * eddy(7)) * smooth(0, 17, h),
      flow.z + c.gust * gust * dz + rough * eddy(11),
    )
  }

  sample({ x, y, z }: Position, out = airSample()) {
    const c = this.conditions
    const { cloud, above, valley, mist, visibility } = surfaceVisibility(
      c, x, y, z, this.driftX, this.driftZ, this.visibilitySample, this.pooling(),
    )
    const u = x - this.driftX, v = z - this.driftZ
    const lag = c.rain + c.snow > 0 ? fallLag(c, y) : 0
    const rain = c.rain > 0 ? c.rain * (1 - above) * fallingShare(c, u, v, lag, rainSpeed) : 0
    const snow = c.snow > 0 ? c.snow * (1 - above) * fallingShare(c, u, v, lag, snowSpeed) : 0
    // Dry flakes can collect as slush on the windshield. Only the liquid
    // fraction of mixed precipitation feeds droplet icing.
    const liquid = Math.max(cloud, rain, (1 - above) * Math.max(mist, c.mist ** 4 * valley))
    out.cloud = cloud
    out.above = above
    out.rain = rain
    out.snow = snow
    out.liquid = liquid
    out.visibility = visibility
    out.temp = c.temp - 0.0065 * y
    return out
  }

  private rateAt(at: Position, speed: number) {
    const air = this.sample(at, this.stationAir)
    return air.liquid && !this.shelters.at(at) ? icingRate(air.temp, air.liquid, speed) : 0
  }

  advance(dt: number, plane: Position & { speed: number; slip?: number }, stations?: Stations<Position> & { pitot: Position }) {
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
    const aloft = windShear(c.base + c.depth / 2, Infinity)
    this.driftX += c.wx * aloft * dt
    this.driftZ += c.wz * aloft * dt
    this.lightning.advance(dt, this)
    this.speed = plane.speed
    this.slip = plane.slip ?? 0
    this.windAt(plane.x, plane.y, plane.z, this.time, this.wind)
    const air = this.sample(plane, this.aircraftAir)
    // Parked in the hangar, the airplane collects neither rain nor ice.
    if (this.shelters.at(plane)) air.rain = air.snow = air.liquid = 0
    const { temp, liquid, rain, snow } = air
    this.icingRate = icingRate(temp, liquid, plane.speed)
    this.bodyIce = iceAfter(this.bodyIce, this.icingRate, temp, dt)
    const ice = this.surfaceIce
    // A wingtip can enter cloud before the cabin, or be sticking out
    // from under a roof. No extra weather queries for a clean warm wing.
    const cold = temp < .1 && temp > -28.1
    this.pitotRate = stations && cold ? this.rateAt(stations.pitot, plane.speed) : this.icingRate
    if (cold || ice.root || ice.left || ice.right || ice.tail) {
      for (const key of icingStations) {
        const at = stations?.[key] ?? plane
        const rate = stations && cold ? this.rateAt(at, plane.speed) : this.icingRate
        ice[key] = iceAfter(ice[key], rate, c.temp - .0065 * at.y, dt)
      }
    }
    const follow = (a: number, b: number, rise: number, fall: number) =>
      blend(a, b, 1 - Math.exp(-dt / (a < b ? rise : fall)))
    this.wetness = follow(this.wetness, c.rain, 9, 150)
    this.film = follow(this.film, rain, 1.4, 8)
    this.slush = follow(this.slush, snow, 13, temp > 0 ? 22 : 105)
    this.condensation = follow(this.condensation, liquid * (1 - smooth(-3, 10, temp)), 11, 31)
  }
}
