import type { Vector3, Quaternion, WebGLRenderer } from 'three'
import { altitude, apron, clamp, runway, smooth } from '../../land'
import type { Plane } from '../../flight'
import { gear } from '../../sim/gear'
import { sampleSurface } from '../../surface'
import { contact } from '../../wilderness/water'
import type { Season } from '../../wilderness/seasons'
import { Exposure, type Air } from './exposure'
import { iceSnow, inletAt } from '../../sim/ice'
import { firm, press, snowfield, trudge, type Going } from '../../sim/soft'
import { lieAt, laying, type Lie } from '../../sim/lie'
import { ecology } from '../../worldsim'
import { foot, type Walker } from './ground'
import { trackMask } from './mask'
import { trackUniforms } from './shader'
import { Store, type Press } from './store'
import { wornTrails } from './worn'
import type { Trails } from '../../wildlife/trails'

type Water = ReturnType<typeof contact>
const wheels = ['left', 'right', 'tail'] as const
const g = 9.81
/** People live by these strips and keep the snow graded down. Out on the bars, passes and glaciers it lies as it fell. */
const kept = new Set(['base', 'outpost', 'village', 'mine', 'lodge', 'homestead', 'port'])
const graded = 0.05

/**
 * Marks that wheels, boots, paws and hooves press into the ground. They stay
 * where they were made until weather takes them (exposure.ts), and the terrain
 * draws them from a small texture that follows the eye (mask.ts, shader.ts).
 * The same snow and mud hold back the wheels and the walk (src/sim/soft.ts).
 */
export function createTracks(renderer: WebGLRenderer | undefined, season: () => Season, trails?: Trails) {
  const exposure = new Exposure(), store = new Store(exposure)

  /** Snow lying at a height: what has just fallen, and the old snow of the high country. */
  function snow(x: number, z: number, height: number, water?: Water) {
    const most = apron(x, z) < 0 || kept.has(runway(x, z)?.type ?? '') ? graded : Infinity
    const { fresh, crust, damp, glaze } = exposure
    if (water?.ice) return onIce(x, z, height, water.top - height)
    return { fresh: Math.min(most, fresh && fresh * lies(x, z).share), old: Math.min(most, snowfield(height, season().snowlineShiftM)), crust, damp, glaze }
  }
  /** Lake ice has its own drifts, and water comes up into its deep snow. */
  function onIce(x: number, z: number, height: number, depth: number) {
    const { fresh, crust, damp, glaze, blowX, blowZ } = exposure
    const lying = iceSnow(x, z, depth, fresh > 0 ? inletAt(x, z) : 0, fresh, snowfield(height + depth, season().snowlineShiftM), blowX, blowZ)
    const dry = 1 - lying.flood
    return { ...lying, crust: crust * dry, damp: Math.max(damp, lying.flood), glaze: glaze * dry }
  }
  const land: Lie = [0, 0, 0]
  /** What the shape of the land here makes of the weather. */
  const lies = (x: number, z: number) => laying(lieAt(x, z, land), exposure.blowX, exposure.blowZ, ecology(x, z)?.canopy ?? 0, soak())
  const lying = (height: number) => Math.max(exposure.fresh, snowfield(height, season().snowlineShiftM))
  /** How soaked the soil is. Break-up leaves it half full of meltwater, and hard frost sets it. */
  const soak = () => exposure.frozen ? 0 : Math.max(exposure.soak, season().name === 'spring-breakup' ? 0.6 : 0)
  /** What lies in a wheel's or a boot's way. Open water has its own drag. */
  function going(x: number, z: number, out: Going) {
    const y = altitude(x, z), water = contact(x, z, season(), y)
    Object.assign(out, bare)
    if (water.top > water.bed || y <= 0) return out
    Object.assign(out, snow(x, z, y, water))
    if (!water.ice) {
      const wet = lies(x, z)
      out.soak = wet.soak
      out.low = wet.low
      out.rut = store.rut(x, z)
    }
    if (out.fresh > 0 || out.old > 0) out.packed = store.packed(x, z)
    return out
  }
  let seen: number[] = []
  const bare: Going = { ...firm(), flood: 0, held: 0 }, under = firm(), felt = [NaN, NaN, NaN, NaN, NaN, NaN], stood = [...felt], rested = [...felt], since = [NaN, NaN, NaN]
  const mask = renderer && trackMask(renderer, store, trails && wornTrails(trails, lying))
  let left = false, wet = 0
  function wheel(p: Plane, i: number, x: number, z: number): Press | undefined {
    const c = p.wheelContacts[i]
    if (!c.surface || !(c.load > 0) || c.water > 0) return
    const y = altitude(x, z)
    const water = c.surface.kind === 'ice' ? contact(x, z, p.season, y) : undefined
    const { radius, width, tailwheelRadius } = p.craft.gear
    const tyre = i === 2 ? { radius: tailwheelRadius, width: 0.05 } : { radius, width }
    const slide = c.speed > 0.3 ? clamp(c.slip / c.speed) : 0
    const mark = press(c.load, tyre, c.surface, snow(x, z, y, water), c.brake * clamp(c.speed / 8) + slide)
    // Every pass through soft mud cuts the rut deeper.
    if (mark && mark.ground !== 'snow' && p.going[i].soak > 0.3) mark.depth += 0.6 * p.going[i].rut
    // A tyre going sideways scrapes with the length of its footprint.
    return mark && { ...mark, width: tyre.width * Math.sqrt(1 - slide * slide) + tyre.radius * 0.7 * slide }
  }

  /** One foot coming down at a point, facing (dx, dz). `load` is newtons, half the walker's weight unless given. */
  function print(who: Walker, x: number, z: number, dx: number, dz: number, load = foot(who).kg * g / 2) {
    const { length, width, boot } = foot(who), y = altitude(x, z)
    const water = contact(x, z, season(), y)
    if (water.top > water.bed || y <= 0) return
    const mark = press(load, { length, width }, sampleSurface(x, z, wet, y, 0, water.ice), snow(x, z, y, water))
    if (!mark) return
    const heading = Math.atan2(dx, dz), sin = Math.sin(heading), cos = Math.cos(heading)
    store.add(x - sin * length / 2, z - cos * length / 2, heading, length, { ...mark, width }, boot ? 'boot' : 'pad')
  }

  return {
    exposure, store, mask, soak,
    /** The going at a point. */
    at: (x: number, z: number) => ({ ...going(x, z, under) }),
    /** How far a boot goes in at a point with `kg` more than the walker in the arms, and the share of the pace left. */
    walk(x: number, z: number, carried: number) {
      const { length, width, kg } = foot('pilot')
      const y = altitude(x, z), { ice } = contact(x, z, season(), y)
      return trudge(kg + carried, { length, width }, sampleSurface(x, z, wet, y, 0, ice), going(x, z, under))
    },
    /** Once each physics step, after the airplane has been placed. */
    wheels(p: Plane, at: { position: Vector3; quaternion: Quaternion }) {
      if (!p.ground) {
        felt.fill(NaN)
        rested.fill(NaN)
        for (const id of wheels) store.roll(id, p.time, 0, 0, 0)
        return
      }
      const { x: qx, y: qy, z: qz, w: qw } = at.quaternion
      const struts = gear(p.wheels)
      for (let i = 0; i < 3; i++) {
        // Forward, up and right of the axle, turned into the world.
        const [f, vy, vx] = struts[i].at, vz = -f
        const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx)
        const x = at.position.x + vx + qw * tx + qy * tz - qz * ty
        const y = at.position.y + vy + qw * ty + qz * tx - qx * tz
        const z = at.position.z + vz + qw * tz + qx * ty - qy * tx
        // Look every hand's breadth, before the wheel leaves its own mark there. Parked, only new weather changes what is underneath.
        if (!(Math.hypot(x - felt[2 * i], z - felt[2 * i + 1]) < 0.08)) {
          felt[2 * i] = x
          felt[2 * i + 1] = z
          going(x, z, p.going[i])
        }
        // Left standing in slush in the cold, it freezes in over an hour or so. A hand's breadth breaks it loose.
        if (!(Math.hypot(x - rested[2 * i], z - rested[2 * i + 1]) < 0.08)) {
          rested[2 * i] = x
          rested[2 * i + 1] = z
          since[i] = exposure.minutes
        }
        const { flood } = p.going[i]
        p.going[i].held = flood && exposure.frozen ? flood * smooth(15, 90, exposure.minutes - since[i]) : 0
        store.roll(wheels[i], p.time, x, y, z, wheel(p, i, x, z))
        // Standing, it settles into a hole of its own.
        const from = Math.hypot(x - stood[2 * i], z - stood[2 * i + 1])
        if (p.sunk[i] > 0.012 && p.groundSpeed < 0.05 && !(from < 0.3)) {
          stood[2 * i] = x
          stood[2 * i + 1] = z
          const on = wheel(p, i, x, z), radius = i === 2 ? p.craft.gear.tailwheelRadius : p.craft.gear.radius
          if (on) {
            const long = 2 * Math.sqrt(2 * radius * p.sunk[i]), sin = Math.sin(p.heading), cos = -Math.cos(p.heading)
            store.add(x - sin * long / 2, z - cos * long / 2, Math.atan2(sin, cos), long, { ...on, width: on.width + 0.04 }, 'strip')
          }
        }
      }
    },
    print,
    /** A step on foot. `carried` is what is in the arms, kg, and `speed` how hard the foot lands, m/s. */
    boot(x: number, z: number, dx: number, dz: number, carried: number, speed: number) {
      left = !left
      const side = left ? 0.09 : -0.09, n = Math.hypot(dx, dz) || 1
      const load = (foot('pilot').kg + carried) * g * (1 + 0.12 * speed)
      print('pilot', x + side * dz / n, z - side * dx / n, dx, dz, load)
    },
    /** Once a frame, before drawing. `air` gives the weather at a career minute. */
    update(minutes: number, air: (minutes: number) => Air, wetness: number, eye: Vector3) {
      wet = wetness
      exposure.advance(minutes, air)
      const now = [exposure.fresh, soak(), season().snowlineShiftM, exposure.blowX, exposure.blowZ, exposure.crust, exposure.damp]
      if (now.some((v, i) => v !== seen[i])) felt.fill(NaN)
      seen = now
      trackUniforms.trackSnow.value = exposure.fresh
      mask?.update(eye, eye.y - altitude(eye.x, eye.z))
    },
    /** For the save. Restoring anything else leaves clean ground. */
    serialize: () => store.serialize(),
    restore: (saved: unknown) => store.restore(saved),
    dispose: () => mask?.dispose(),
  }
}
export type Tracks = ReturnType<typeof createTracks>
