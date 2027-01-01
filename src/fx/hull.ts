import type * as T from 'three'
import { smooth } from '../land'
import { hull, place } from '../sim/floats'
import { floats as lines } from '../sim/parts/n72ak'

// Where a float meets the water: ahead of `bow` its keel is dry, and past `stern` the water has left
// it, at the step once it planes and at the tail while it wallows.
export const meeting = () => ({ wet: false, bow: 0, stern: 0, half: 0 })
const gap = 0.1
/** A hull that rocks wets and bares metres of its flat bottom at once, but the water takes this long to follow, s. */
const following = 0.35
/** `side` is -1 for the left float and 1 for the right, `level` the water's height and `speed` through it. `out` is that float's own, kept from frame to frame. */
export function meet(root: T.Object3D, at: T.Vector3, side: number, level: number, speed: number, dt: number, out: ReturnType<typeof meeting>) {
  let wet = false, bow = 0, stern = 0
  const end = -lines.aft * (1 - smooth(5, 9, speed))
  for (let s = lines.fore; s >= end - 1e-6; s -= gap) {
    if (alongside(root, at, side, s, 0).y > level) continue
    if (!wet) bow = s
    stern = s
    wet = true
  }
  if (wet) {
    const k = out.wet ? 1 - Math.exp(-dt / following) : 1
    out.bow += (bow - out.bow) * k
    out.stern += (stern - out.stern) * k
    out.half = hull(out.stern).beam / 2
  }
  out.wet = wet
  return wet
}
/** A point on the bottom of a float `s` metres ahead of the step and `across` outward of its keel, in the world. */
export function alongside(root: T.Object3D, at: T.Vector3, side: number, s: number, across: number) {
  const [forward, up] = place(s, hull(s).keel)
  return at.set(side * lines.track + across, up, -forward).applyQuaternion(root.quaternion).add(root.position)
}
/** How fast the wave of a bow runs out from it, m/s. It keeps Kelvin's angle until the hull outruns its own wave, and then no longer widens. */
export const spreading = (speed: number) => Math.tan(Math.asin(1 / 3)) * Math.min(speed, 0.6 * Math.sqrt(9.81 * (lines.fore + lines.aft)))
