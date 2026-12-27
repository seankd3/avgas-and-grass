import * as T from 'three'
import type { Plane } from '../flight'
import { altitude } from '../land'
import type { Board, Tracks } from '../fx/tracks'
import { contact } from '../wilderness/water'
import { anchors, type Point } from './anchors'
import type { RayHit } from './body'
import { catalog } from './catalog'
import type { Kind } from './inventory'
import { grips, Push, pushable, type Grip } from './push'

// Getting an airplane out of snow and mud by hand. The fire button works whatever is in the hands:
// the shovel digs, the boards are laid, the snowshoes are strapped on, and empty hands push.

export type Ground = Pick<Tracks, 'soft' | 'dig' | 'planks'>
type Way = { x: number; z: number; dx: number; dz: number }
export type Task =
  | ({ kind: 'dig'; what: 'snow' | 'mud' } & Way)
  | ({ kind: 'lay' } & Way)
  | { kind: 'strap' }
  | { kind: 'push'; grip: Grip }

/** One stroke of the shovel, s, and how far through it the blade is loaded. */
export const stroke = 1.15, bite = 0.42
/** How hard the work is, as an Exposure's activity (survival.ts): about a brisk walk uphill. */
const work = { dig: 1.3, push: 1.3 }
/** An arm's length and a lean from the feet, m. */
const reach = 2.4

const none: readonly Board[] = []
/** Where a board lies if it is flat enough on the ground to roll on. */
const lying = new T.Vector3(), upright = new T.Vector3()
export function boardAt(position: T.Vector3, quaternion: T.Quaternion): Board | undefined {
  upright.set(0, 1, 0).applyQuaternion(quaternion)
  if (Math.abs(upright.y) < 0.9 || Math.abs(position.y - altitude(position.x, position.z)) > 0.25) return
  lying.set(0, 0, 1).applyQuaternion(quaternion)
  const [half, , long] = catalog.planks.half
  return { x: position.x, z: position.z, heading: Math.atan2(lying.x, lying.z), length: 2 * long, width: 2 * half }
}
/** A board trodden into the ground at a spot, its top just proud, running along (dx, dz) on the slope. */
export function bed({ x, z, dx, dz }: Way, position: T.Vector3, quaternion: T.Quaternion) {
  const e = 0.6
  upright.set(altitude(x - e, z) - altitude(x + e, z), 2 * e, altitude(x, z - e) - altitude(x, z + e)).normalize()
  quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), upright)
  quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(dx, dz)))
  position.set(x, altitude(x, z) - catalog.planks.half[1] + 0.012, z)
}

export function rescue(d: {
  root: T.Object3D
  plane: Plane
  ground?: Ground | undefined
  ray: (from: T.Vector3, dir: T.Vector3, max: number) => RayHit | null
  /** The blade has come up loaded. */
  dug: (what: 'snow' | 'mud', at: Way) => void
  lay: (at: Way) => void
  strap: () => void
}) {
  const p = d.plane, push = new Push()
  const wheels: Point[] = [...anchors.wheels, anchors.hull[anchors.hull.length - 1].at]
  const at = new T.Vector3(), to = new T.Vector3()
  let task: Task | null = null, grip: Grip | null = null
  let t = -1 // seconds into a stroke, or below 0 with the blade at rest
  let load: Extract<Task, { kind: 'dig' }> | undefined
  let felt = { x: NaN, z: NaN, what: undefined as 'snow' | 'mud' | undefined }

  const world = (point: Point) => d.root.localToWorld(at.set(...point))
  /** How far off the dot a point on the airplane is, or nothing if it is out of reach or behind something. */
  function off(point: Point, eye: T.Vector3, dir: T.Vector3) {
    to.copy(world(point)).sub(eye)
    const along = to.dot(dir)
    if (along < 0.1 || along > reach) return Infinity
    const far = to.length()
    const hit = d.ray(eye, to.normalize(), far)
    // From straight behind, the rudder stands between the eye and the tail. The hands go round it, but not through the cabin.
    if (hit && hit.distance < far - (hit.what === 'plane' ? 1 : 0.6)) return Infinity
    return Math.sqrt(Math.max(0, far * far - along * along))
  }
  const nearest = <V>(list: readonly V[], of: (v: V) => Point, radius: number, eye: T.Vector3, dir: T.Vector3) => {
    let best: V | undefined, least = radius
    for (const v of list) {
      const o = off(of(v), eye, dir)
      if (o < least) (best = v), (least = o)
    }
    return best
  }
  function soft(x: number, z: number) {
    if (!(Math.hypot(x - felt.x, z - felt.z) < 0.05)) felt = { x, z, what: d.ground?.soft(x, z) }
    return felt.what
  }
  function choose(eye: T.Vector3, dir: T.Vector3, kind: Kind | null): Task | null {
    if (kind === 'snowshoes') return { kind: 'strap' }
    if (kind === null) {
      if (!pushable(p)) return null
      const grip = nearest(grips, (g) => g.at, 0.5, eye, dir)
      return grip ? { kind: 'push', grip } : null
    }
    if (kind !== 'shovel' && kind !== 'planks') return null
    // At a wheel the work lines up with the airplane. Anywhere else it is where the dot is.
    const dx = Math.sin(p.heading), dz = -Math.cos(p.heading)
    const wheel = p.ground && !p.floats ? nearest(wheels, (w) => w, 0.45, eye, dir) : undefined
    let way: Way
    if (wheel) {
      const { x, z } = world(wheel)
      // The near end of a board goes under the tyre, and the rest lies ahead of it.
      const ahead = kind === 'planks' ? catalog.planks.half[2] - 0.12 : 0
      way = { x: x + dx * ahead, z: z + dz * ahead, dx, dz }
    } else {
      if (dir.y > -0.3) return null
      const hit = d.ray(eye, dir, 2.8)
      if (hit?.what !== 'terrain') return null
      const { x, z } = hit.point, n = Math.hypot(dir.x, dir.z) || 1
      // Near the airplane a board is squared up with it, ready to be rolled onto.
      way = kind === 'planks' && Math.hypot(x - p.x, z - p.z) < 6 ? { x, z, dx, dz } : { x, z, dx: dir.x / n, dz: dir.z / n }
    }
    if (kind === 'planks') {
      const water = contact(way.x, way.z, p.season)
      return !water.ice && water.top > water.bed ? null : { kind: 'lay', ...way }
    }
    const what = soft(way.x, way.z)
    return what ? { kind: 'dig', what, ...way } : null
  }

  return {
    get task() { return task },
    get grip() { return grip },
    /** The extra work the body is doing. */
    get work() { return grip ? work.push : t >= 0 ? work.dig : 0 },
    /** How far through a stroke the shovel is, 0 at rest. */
    get stroke() { return t < 0 ? 0 : t / stroke },
    /** Once a frame on foot. `kind` is what the hands hold, or undefined when they are busy with something else. */
    frame(dt: number, s: { eye: T.Vector3; dir: T.Vector3; kind: Kind | null | undefined; fire: boolean; held: boolean; pace: number }) {
      task = s.kind === undefined ? null : choose(s.eye, s.dir, s.kind)
      const was = grip
      if (grip && (!s.held || s.kind !== null || !pushable(p) || world(grip.at).distanceTo(s.eye) > reach + 0.6)) grip = null
      if (!grip && s.held && task?.kind === 'push') grip = task.grip
      if (!grip) push.rest(dt)
      if (s.fire && task?.kind === 'lay') d.lay(task)
      else if (s.fire && task?.kind === 'strap') d.strap()
      if (s.kind !== 'shovel') t = -1
      else {
        if (t < 0 && s.held && task?.kind === 'dig') t = 0
        if (t >= 0) {
          const before = t / stroke
          t += dt * s.pace
          if (before < bite && t / stroke >= bite) {
            load = task?.kind === 'dig' ? task : undefined
            if (load && d.ground?.dig(load.x, load.z, load.dx, load.dz)) {
              felt.x = NaN
              d.dug(load.what, load)
            }
          }
          if (t >= stroke) t = -1
        }
      }
      return grip && !was ? 'pushed' as const : undefined
    },
    /** The push for one physics step of the airplane, toward (x, z). */
    lean: (x: number, z: number, strength: number, dt: number) => grip ? push.lean(p, grip, x, z, strength, dt) : undefined,
    boards: (list: readonly Board[] = none) => d.ground?.planks(list),
    /** The hands are wanted elsewhere: climbing in, flying. */
    release() {
      grip = task = null
      t = -1
    },
  }
}
