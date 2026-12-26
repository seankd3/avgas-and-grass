import type { Vector3, Quaternion, WebGLRenderer } from 'three'
import { altitude, clamp } from '../../land'
import type { Plane } from '../../flight'
import { gear } from '../../sim/gear'
import { sampleSurface } from '../../surface'
import { contact } from '../../wilderness/water'
import type { Season } from '../../wilderness/seasons'
import { Exposure, type Air } from './exposure'
import { foot, press, snowfield, type Walker } from './ground'
import { trackMask } from './mask'
import { Store, type Press } from './store'
import { wornTrails } from './worn'
import type { Trails } from '../../wildlife/trails'

const wheels = ['left', 'right', 'tail'] as const
const g = 9.81

/**
 * Marks that wheels, boots, paws and hooves press into the ground. They stay
 * where they were made until weather takes them (exposure.ts), and the terrain
 * draws them from a small texture that follows the eye (mask.ts, shader.ts).
 * The ground underfoot never moves: this is only what it looks like.
 */
export function createTracks(renderer: WebGLRenderer | undefined, season: () => Season, trails?: Trails) {
  const exposure = new Exposure(), store = new Store(exposure)

  /** Snow lying at a height, m: what has just fallen, or the old snow of the high country. */
  const lying = (height: number) => Math.max(exposure.fresh, snowfield(height, season().snowlineShiftM))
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
    const mark = press(c.load, tyre, c.surface, lying(y), c.brake * clamp(c.speed / 8) + slide)
    // A tyre going sideways scrapes with the length of its footprint.
    return mark && { ...mark, width: tyre.width * Math.sqrt(1 - slide * slide) + tyre.radius * 0.7 * slide }
  }

  /** One foot coming down at a point, facing (dx, dz). `load` is newtons, half the walker's weight unless given. */
  function print(who: Walker, x: number, z: number, dx: number, dz: number, load = foot(who).kg * g / 2) {
    const { length, width, boot } = foot(who), y = altitude(x, z)
    const water = contact(x, z, season(), y)
    if (water.ice || water.top > water.bed || y <= 0) return
    const mark = press(load, { length, width }, sampleSurface(x, z, wet, y), lying(y))
    if (!mark) return
    const heading = Math.atan2(dx, dz), sin = Math.sin(heading), cos = Math.cos(heading)
    store.add(x - sin * length / 2, z - cos * length / 2, heading, length, { ...mark, width }, boot ? 'boot' : 'pad')
  }

  return {
    exposure, store, mask,
    /** Once each physics step, after the airplane has been placed. */
    wheels(p: Plane, at: { position: Vector3; quaternion: Quaternion }) {
      if (!p.ground) {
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
        store.roll(wheels[i], p.time, x, y, z, wheel(p, i, x, z))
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
      mask?.update(eye, eye.y - altitude(eye.x, eye.z))
    },
    /** For the save. Restoring anything else leaves clean ground. */
    serialize: () => store.serialize(),
    restore: (saved: unknown) => store.restore(saved),
    dispose: () => mask?.dispose(),
  }
}
export type Tracks = ReturnType<typeof createTracks>
