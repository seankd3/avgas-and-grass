import type { Vector3 } from 'three'
import { blend, clamp, ice, noise, smooth, surveyAltitude } from '../land'
import { canopyAt, inland, region } from '../worldsim'
import type { Atmosphere } from './atmosphere'
import { cloudRank } from './cloudField'

// Sunlit patches heat rising columns. For a circular cross section the area
// element is proportional to d(radius²). This profile integrates to zero:
// the broad sink around each rising core carries the same air back down.
export function plume(radiusSquared: number) {
  return radiusSquared >= 1 ? 0 : (1 - radiusSquared) ** 3 * (1 - 5 * radiusSquared)
}

const pitch = 460
const bearings = 12, turn = Math.PI * 2 / bearings

// Only fixed survey data goes into the cache. The camera's fine relief,
// current wind, daylight, clouds and the wetness of the soil never do.
function patch(i: number, j: number) {
  const x = pitch * (i + .3 * (noise(i, j) - .5))
  const z = pitch * (j + .3 * (noise(i + 47, j) - .5))
  const y = surveyAltitude(x, z)
  const dry = y <= 0 || inland(x, z) > 0 ? 0 : (1 - ice(x, z)) * (1 - .62 * canopyAt(x, z))
  const rim = new Float32Array(bearings)
  let nx = 0, nz = 0
  if (dry > 0) {
    nx = (surveyAltitude(x - 60, z) - surveyAltitude(x + 60, z)) / 120
    nz = (surveyAltitude(x, z - 60) - surveyAltitude(x, z + 60)) / 120
    for (let k = 0; k < bearings; k++) {
      const dx = Math.cos(k * turn), dz = Math.sin(k * turn)
      for (const r of [300, 1050, 2800]) {
        const rise = surveyAltitude(x + r * dx, z + r * dz) - y
        rim[k] = Math.max(rim[k], Math.atan2(rise, r))
      }
    }
  }
  return { i, j, x, y, z, dry, nx, nz, rim, phase: 6.28 * noise(i, j + 223) }
}

export class Thermals {
  private row = region?.row
  private col = region?.col
  private readonly land = new Array<ReturnType<typeof patch> | undefined>(64)

  sample(air: Atmosphere, sun: Vector3, x: number, y: number, z: number, h: number, speed: number, time: number) {
    const c = air.conditions
    if (sun.y <= .06 || h <= 12 || h >= 1450 || y >= c.base || speed >= 12) return 0
    const heat = smooth(.06, .53, sun.y) * (1 - smooth(.4, .87, c.cover)) *
      (1 - smooth(5, 12, speed)) * (1 - smooth(0, .04, air.lying.x)) *
      (1 - .86 * Math.max(air.wetness, air.lying.y, c.rain, c.snow))
    if (heat <= 0) return 0
    if (this.row !== region?.row || this.col !== region?.col) {
      this.row = region?.row
      this.col = region?.col
      this.land.fill(undefined)
    }

    // Follow the column downwind as it climbs. Cap the lean as the
    // boundary layer mixes. Above cloud base the cloud field takes over.
    const lean = 135 * (1 - Math.exp(-h / 540))
    const u = x - lean * c.wx, v = z - lean * c.wz
    const a = Math.floor(u / pitch), b = Math.floor(v / pitch)
    const angle = Math.atan2(sun.z, sun.x) / turn + bearings
    const k = Math.floor(angle), elevation = Math.asin(clamp(sun.y))
    // Maximum radius plus jitter is less than one grid interval. The four
    // surrounding centres include every possible contributor, even at a seam.
    const radius = 205 + 160 * smooth(0, 850, h)
    let lift = 0
    for (let i = a; i <= a + 1; i++) for (let j = b; j <= b + 1; j++) {
      const index = (i & 7) + 8 * (j & 7)
      let p = this.land[index]
      if (!p || p.i !== i || p.j !== j) p = this.land[index] = patch(i, j)
      const radial = plume(((u - p.x) ** 2 + (v - p.z) ** 2) / (radius * radius))
      if (!radial || !p.dry) continue
      const horizon = blend(p.rim[k % bearings], p.rim[(k + 1) % bearings], angle - k)
      const facing = (sun.y + sun.x * p.nx + sun.z * p.nz) / Math.hypot(1, p.nx, p.nz)
      const beam = smooth(-.04, .08, elevation - horizon) * smooth(0, .8, facing)
      const reach = Math.max(0, c.base - p.y) / sun.y
      const rank = cloudRank(p.x + sun.x * reach - air.driftX, p.z + sun.z * reach - air.driftZ)
      const shade = smooth(.94, 1.13, rank + c.cover)
      const pulse = .72 + .28 * Math.sin(p.phase + time / 24)
      lift += radial * p.dry * beam * (1 - .78 * shade) * pulse * smooth(0, 60, y - p.y) * smooth(-6, 14, c.temp - .0065 * p.y)
    }
    return 3.2 * heat * lift * smooth(12, 90, h) * (1 - smooth(720, 1450, h)) * smooth(0, 220, c.base - y)
  }
}
