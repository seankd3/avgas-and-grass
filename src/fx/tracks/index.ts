import type { Vector3, Quaternion, Scene, WebGLRenderer } from 'three'
import { altitude, clamp } from '../../land'
import type { Plane } from '../../flight'
import { gear } from '../../sim/gear'
import { sampleSurface } from '../../surface'
import { contact } from '../../wilderness/water'
import type { Season } from '../../wilderness/seasons'
import { Exposure, type Air } from './exposure'
import { firm, press, snowfield, trudge, type Going } from '../../sim/soft'
import { lieAt, laying, type Lie } from '../../sim/lie'
import { Drifts, graded, ploughed } from '../../sim/drifts'
import { ecology } from '../../worldsim'
import { foot, type Walker } from './ground'
import { trackMask } from './mask'
import { createMounds } from './mounds'
import { trackUniforms } from './shader'
import { Store, type Press } from './store'
import { wornTrails } from './worn'
import type { Trails } from '../../wildlife/trails'

const wheels = ['left', 'right', 'tail'] as const
const g = 9.81
/** The steepest a wheel is carried up onto a drift, rise over run. */
const climb = 0.6

/**
 * Marks that wheels, boots, paws and hooves press into the ground. They stay
 * where they were made until weather takes them (exposure.ts), and the terrain
 * draws them from a small texture that follows the eye (mask.ts, shader.ts).
 * The same snow and mud hold back the wheels and the walk (src/sim/soft.ts).
 */
export function createTracks(renderer: WebGLRenderer | undefined, season: () => Season, trails?: Trails, drifts = new Drifts(), scene?: Scene) {
  const exposure = new Exposure(), store = new Store(exposure), mounds = scene && createMounds(scene, drifts)

  /** Snow lying at a height: what has just fallen, and the old snow of the high country. */
  function snow(x: number, z: number, height: number, heaped = true) {
    const most = ploughed(x, z) ? graded : Infinity
    const { fresh, crust, damp, glaze } = exposure, { pile, dug } = heaped ? drifts.at(x, z, drift) : even
    return { fresh: Math.min(most, fresh && fresh * lies(x, z).share * (1 - dug)) + pile, rise: pile, old: Math.min(most, snowfield(height, season().snowlineShiftM)), crust, damp, glaze }
  }
  const land: Lie = [0, 0, 0], drift = { pile: 0, dug: 0 }, even = { ...drift }
  /** What the shape of the land here makes of the weather. */
  const lies = (x: number, z: number) => laying(lieAt(x, z, land), exposure.blowX, exposure.blowZ, ecology(x, z)?.canopy ?? 0, soak())
  const lying = (height: number) => Math.max(exposure.fresh, snowfield(height, season().snowlineShiftM))
  /** How soaked the soil is. Break-up leaves it half full of meltwater, and hard frost sets it. */
  const soak = () => exposure.frozen ? 0 : Math.max(exposure.soak, season().name === 'spring-breakup' ? 0.6 : 0)
  /** What lies in a wheel's or a boot's way. Wind keeps lake ice clear, and water has its own drag. */
  function going(x: number, z: number, out: Going, heaped = true) {
    const y = altitude(x, z), water = contact(x, z, season(), y)
    Object.assign(out, bare)
    if (water.ice || water.top > water.bed || y <= 0) return out
    Object.assign(out, snow(x, z, y, heaped))
    const wet = lies(x, z)
    out.soak = wet.soak
    out.low = wet.low
    out.rut = store.rut(x, z)
    if (out.fresh > 0 || out.old > 0) out.packed = store.packed(x, z)
    return out
  }
  let seen: number[] = []
  const bare = firm(), under = firm(), felt = [NaN, NaN, NaN, NaN, NaN, NaN], stood = [...felt]
  let aged = false
  const mask = renderer && trackMask(renderer, store, trails && wornTrails(trails, lying))
  let left = false, wet = 0
  function wheel(p: Plane, i: number, x: number, z: number): Press | undefined {
    const c = p.wheelContacts[i]
    if (!c.surface || !(c.load > 0) || c.water > 0) return
    const y = altitude(x, z)
    // Lake ice belongs to the water, which has no ground to press.
    if (c.surface.kind === 'ice' && contact(x, z, p.season, y).ice) return
    const { radius, width, tailwheelRadius } = p.craft.gear
    const tyre = i === 2 ? { radius: tailwheelRadius, width: 0.05 } : { radius, width }
    const slide = c.speed > 0.3 ? clamp(c.slip / c.speed) : 0
    const mark = press(c.load, tyre, c.surface, snow(x, z, y), c.brake * clamp(c.speed / 8) + slide)
    // Every pass through soft mud cuts the rut deeper.
    if (mark && mark.ground !== 'snow' && p.going[i].soak > 0.3) mark.depth += 0.6 * p.going[i].rut
    // A tyre going sideways scrapes with the length of its footprint.
    return mark && { ...mark, width: tyre.width * Math.sqrt(1 - slide * slide) + tyre.radius * 0.7 * slide }
  }

  /** One foot coming down at a point, facing (dx, dz). `load` is newtons, half the walker's weight unless given. */
  function print(who: Walker, x: number, z: number, dx: number, dz: number, load = foot(who).kg * g / 2) {
    const { length, width, boot } = foot(who), y = altitude(x, z)
    const water = contact(x, z, season(), y)
    if (water.ice || water.top > water.bed || y <= 0) return
    const mark = press(load, { length, width }, sampleSurface(x, z, wet, y), snow(x, z, y))
    if (!mark) return
    const heading = Math.atan2(dx, dz), sin = Math.sin(heading), cos = Math.cos(heading)
    store.add(x - sin * length / 2, z - cos * length / 2, heading, length, { ...mark, width }, boot ? 'boot' : 'pad')
  }

  return {
    exposure, store, mask, soak,
    /** The going at a point, or in the open around it when the drifts and banks are left out. */
    at: (x: number, z: number, heaped = true) => ({ ...going(x, z, under, heaped) }),
    /** How far a boot goes in at a point with `kg` more than the walker in the arms, and the share of the pace left. */
    walk(x: number, z: number, carried: number) {
      const { length, width, kg } = foot('pilot')
      const step = trudge(kg + carried, { length, width }, sampleSurface(x, z, wet), going(x, z, under))
      // The walker stands on top of a drift, less what the boot sinks.
      return { ...step, depth: step.depth - under.rise }
    },
    /** Once each physics step, after the airplane has been placed. */
    wheels(p: Plane, at: { position: Vector3; quaternion: Quaternion }) {
      if (!p.ground) {
        felt.fill(NaN)
        for (const id of wheels) store.roll(id, p.time, 0, 0, 0)
        return
      }
      const { x: qx, y: qy, z: qz, w: qw } = at.quaternion
      const struts = gear(p.wheels)
      if (p.groundSpeed < 0.05) drifts.park(p.x, p.z, p.heading)
      for (let i = 0; i < 3; i++) {
        // Forward, up and right of the axle, turned into the world.
        const [f, vy, vx] = struts[i].at, vz = -f
        const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx)
        const x = at.position.x + vx + qw * tx + qy * tz - qz * ty
        const y = at.position.y + vy + qw * ty + qz * tx - qx * tz
        const z = at.position.z + vz + qw * tz + qx * ty - qy * tx
        // Look every hand's breadth, before the wheel leaves its own mark there. Parked, only new weather changes what is underneath.
        const on = p.going[i], gone = Math.hypot(x - felt[2 * i], z - felt[2 * i + 1])
        if (aged || !(gone < 0.08)) {
          // Rolling carries it up onto a drift. Snow that gathers round a standing wheel does not lift it.
          // Nor is it lifted where it has just been put down, only as it rolls from there.
          const was = on.rise, rolled = gone < 2, step = climb * gone
          felt[2 * i] = x
          felt[2 * i + 1] = z
          going(x, z, on)
          on.rise = rolled ? clamp(on.rise, was - step, was + step) : 0
        }
        store.roll(wheels[i], p.time, x, y, z, wheel(p, i, x, z))
        // Standing, it settles into a hole of its own.
        const from = Math.hypot(x - stood[2 * i], z - stood[2 * i + 1])
        if (p.sunk[i] > 0.012 && p.groundSpeed < 0.05 && !(from < 0.3)) {
          stood[2 * i] = x
          stood[2 * i + 1] = z
          const mark = wheel(p, i, x, z), radius = i === 2 ? p.craft.gear.tailwheelRadius : p.craft.gear.radius
          if (mark) {
            const long = 2 * Math.sqrt(2 * radius * p.sunk[i]), sin = Math.sin(p.heading), cos = -Math.cos(p.heading)
            store.add(x - sin * long / 2, z - cos * long / 2, Math.atan2(sin, cos), long, { ...mark, width: mark.width + 0.04 }, 'strip')
          }
        }
      }
      aged = false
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
      if (now.some((v, i) => v !== seen[i])) aged = true
      drifts.weather(exposure)
      seen = now
      trackUniforms.trackSnow.value = exposure.fresh
      mask?.update(eye, eye.y - altitude(eye.x, eye.z))
      mounds?.update(eye)
    },
    /** For the save. Restoring anything else leaves clean ground. */
    serialize: () => store.serialize(),
    restore: (saved: unknown) => store.restore(saved),
    dispose() {
      mask?.dispose()
      mounds?.dispose()
    },
  }
}
export type Tracks = ReturnType<typeof createTracks>
