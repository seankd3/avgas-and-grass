import type * as T from 'three'
import { smooth } from '../land'
import { hull, place } from '../sim/floats'
import { floats as lines } from '../sim/parts/n72ak'

// Where a float meets the water: ahead of `bow` its keel is dry, and past `stern` the water has left
// it, at the step once it planes and at the tail while it wallows.
export const meeting = () => ({ bow: 0, stern: 0, half: 0 })
const gap = 0.1
/** `side` is -1 for the left float and 1 for the right, `level` the water's height and `speed` through it. */
export function meet(root: T.Object3D, at: T.Vector3, side: number, level: number, speed: number, out: ReturnType<typeof meeting>) {
  let wet = false
  out.bow = out.stern = 0
  const end = -lines.aft * (1 - smooth(5, 9, speed))
  for (let s = lines.fore; s >= end - 1e-6; s -= gap) {
    if (alongside(root, at, side, s, 0).y > level) continue
    if (!wet) out.bow = s
    out.stern = s
    wet = true
  }
  if (wet) out.half = hull(out.stern).beam / 2
  return wet
}
/** A point on the bottom of a float `s` metres ahead of the step and `across` outward of its keel, in the world. */
export function alongside(root: T.Object3D, at: T.Vector3, side: number, s: number, across: number) {
  const [forward, up] = place(s, hull(s).keel)
  return at.set(side * lines.track + across, up, -forward).applyQuaternion(root.quaternion).add(root.position)
}
/** How fast the wave of a bow runs out from it, m/s. It keeps Kelvin's angle until the hull outruns its own wave, and then no longer widens. */
export const spreading = (speed: number) => Math.tan(Math.asin(1 / 3)) * Math.min(speed, 0.6 * Math.sqrt(9.81 * (lines.fore + lines.aft)))
