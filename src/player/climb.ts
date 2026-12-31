// Climbing out of and into the PA-18, as first-person keyframes in the aircraft's own frame
// (+x toward the right door, -z toward the propeller). The eye follows a smooth spline through the
// keys and the head turns with them, so the move is one continuous shot with no cut.
//
// Out: the door swings open, the head turns to it, the pilot shifts across, ducks under the wing
// and the upper door, steps down onto the step and then the gravel (a small dip), and turns round
// to face the airplane. In: steps up facing the cabin, ducks in, drops into the front seat and
// pulls the door shut, ending exactly on the cockpit view.
import { anchors } from './anchors'

export type Pose = { p: [number, number, number]; yaw: number; pitch: number; roll: number }
export type Key = Pose & { t: number; cue?: Cue }
export type Cue = 'step' | 'land' | 'door-close' | 'seat'

// Seconds for each direction.
export const climbTime = { out: 2.85, in: 2.6 }

export const seat: Pose = { p: [...anchors.seat.eye], yaw: 0, pitch: anchors.seat.pitch, roll: 0 }

// `ground` is the ground's height in the aircraft frame below the door, `eye` the standing eye height.
// `at` is where in it the pilot ends up standing, or crouching under a wing that has come down.
export function outKeys(start: Pose, ground: number, eye: number, at: readonly [number, number, number] = anchors.outside): Key[] {
  // Move aft of the root sight tube before crossing the sill. The open
  // sash is just under the wing and the rear lift strut runs below the step.
  const [ox, , oz] = at, low = Math.min(0.55, ground + eye + 0.36)
  const keys: Key[] = [
    { t: 0, ...start },
    { t: 0.5, p: [0.05, 0.795, -0.07], yaw: 1.15, pitch: -0.3, roll: 0 }, // turn to the opening door
    { t: 0.95, p: [0.24, 0.68, 0.015], yaw: 1.35, pitch: -0.42, roll: 0.06 }, // shift across, legs out
    { t: 1.4, p: [0.52, 0.5, 0.06], yaw: 1.45, pitch: -0.55, roll: -0.05 }, // duck under wing and door
    { t: 1.8, p: [0.82, low, 0.14], yaw: 1.55, pitch: -0.6, roll: 0.03, cue: 'step' }, // on the step
    { t: 2.15, p: [1.06, ground + eye - 0.14, 0.32], yaw: 2.5, pitch: -0.35, roll: -0.02, cue: 'land' }, // gravel
    { t: climbTime.out, p: [ox, ground + eye, oz], yaw: 1.5 * Math.PI - 0.2, pitch: -0.08, roll: 0 }, // face it
  ]
  return unwrap(keys)
}

export function inKeys(start: Pose, ground: number, eye: number): Key[] {
  const keys: Key[] = [
    { t: 0, ...start },
    { t: 0.55, p: [1.05, ground + eye - 0.05, 0.25], yaw: -1.45, pitch: -0.2, roll: 0 }, // at the step
    { t: 1.0, p: [0.78, 0.45, 0.12], yaw: -1.4, pitch: -0.35, roll: 0.04, cue: 'step' }, // up, ducking
    { t: 1.45, p: [0.48, 0.55, 0.06], yaw: -0.9, pitch: -0.25, roll: -0.05 }, // lean in under the wing
    { t: 1.95, p: [0.18, 0.71, -0.02], yaw: -0.35, pitch: -0.2, roll: 0.03, cue: 'seat' }, // into the seat
    { t: 2.15, p: [0.1, 0.77, -0.07], yaw: 0.55, pitch: -0.3, roll: 0, cue: 'door-close' }, // pull the door shut
    { t: climbTime.in, ...seat }, // settled, on the cockpit view
  ]
  return unwrap(keys)
}

// The authored keys already wind the way the head should turn. The starting pose comes from
// wherever the player was looking, so turn it to the equivalent heading nearest the next key.
function unwrap(keys: Key[]) {
  keys[0].yaw = keys[1].yaw + wrap(keys[0].yaw - keys[1].yaw)
  return keys
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

// Cubic Hermite through the keys with Catmull-Rom tangents: smooth position and heading, gentle
// starts and stops at the ends.
export function sample(keys: Key[], time: number): Pose {
  const n = keys.length
  const t = Math.max(keys[0].t, Math.min(keys[n - 1].t, time))
  let i = 0
  while (i < n - 2 && t > keys[i + 1].t) i++
  const k0 = keys[Math.max(0, i - 1)],
    k1 = keys[i],
    k2 = keys[i + 1],
    k3 = keys[Math.min(n - 1, i + 2)]
  const h = k2.t - k1.t
  const u = h > 0 ? (t - k1.t) / h : 1
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1,
    h10 = u ** 3 - 2 * u ** 2 + u,
    h01 = -2 * u ** 3 + 3 * u ** 2,
    h11 = u ** 3 - u ** 2
  // Tangents per second, zero at the first and last key so the move eases in and out.
  const slope = (f: (k: Key) => number, a: Key, b: Key, c: Key, end: boolean) =>
    end ? 0 : (f(c) - f(a)) / Math.max(1e-6, c.t - a.t)
  const value = (f: (k: Key) => number) =>
    h00 * f(k1) +
    h10 * h * slope(f, k0, k1, k2, i === 0) +
    h01 * f(k2) +
    h11 * h * slope(f, k1, k2, k3, i + 1 === n - 1)
  return {
    p: [value((k) => k.p[0]), value((k) => k.p[1]), value((k) => k.p[2])],
    yaw: value((k) => k.yaw),
    pitch: value((k) => k.pitch),
    roll: value((k) => k.roll),
  }
}

// Cues passed between two times, for footsteps, the seat and the door.
export const cues = (keys: Key[], from: number, to: number) =>
  keys.filter((k) => k.cue && k.t > from && k.t <= to).map((k) => k.cue!)
