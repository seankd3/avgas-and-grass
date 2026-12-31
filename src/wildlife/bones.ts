import { smooth } from '../land'
import type { Behavior, Mammal } from './behavior'
import type { Point } from './sculpt'

// The skeleton every mammal here shares, and how it moves. A pose is one matrix for each bone that
// carries the animal as sculpted, standing square, to where that bone has gone.

export const bone = { hips: 0, chest: 1, neck: 2, nape: 3, head: 4, jaw: 5, tail: 6, ear: 8 }
/** Thigh or upper arm, shin and foot of one leg: hind left, hind right, fore left, fore right. */
export const limb = (leg: number, part: number) => 9 + leg * 3 + part
export const boneCount = 21
/** The same bone on the other side. */
export const mirrored = (b: number) => (b === 7 ? 8 : b === 8 ? 7 : b < 9 ? b : limb(Math.floor((b - 9) / 3) ^ 1, (b - 9) % 3))

type Flat = [y: number, z: number]
export type Frame = {
  /** Metres that the stride is measured in. A longer leg takes longer steps. */
  unit: number
  hips: Flat; chest: Flat; neck: Flat; nape: Flat; head: Flat; jaw: Flat; tail: Flat; ear: Point
  /** Hip, hock and fetlock, then shoulder, wrist and fetlock, of the right side. */
  hind: [Point, Point, Point]
  fore: [Point, Point, Point]
  nose: Flat
  /** How steeply the face hangs at rest, and how steeply and how high off the ground it feeds. */
  face: number
  feed: { face: number; height: number }
  /** Half the width of the trunk, for lying on its side. */
  girth: number
}

/** How one animal differs from the sculpture: a calf's big head, a rutting bull's thick neck. */
export type Shape = { neck: number; head: number; trunk: number }
export const plain: Shape = { neck: 1, head: 1, trunk: 1 }

/** Where an animal is in its stride, in radians. The legs of a bigger one take longer steps. */
export const cycle = (unit: number, stride: number, scale: number) => stride / (unit * scale)
/** The share of a full step it takes at a pace. A slow one is short, so that no foot slides. */
export const reach = (speed: number) => smooth(0, 1, speed)
/** Units in a stride, and the share of it a foot stays down: only as far as its leg can follow the ground. */
export function step(speed: number, leg: number) {
  const stride = 1.3 + 3.5 * smooth(0, 12, speed)
  return { stride, contact: Math.min(0.56 - 0.32 * smooth(4, 9, speed), (2 * 0.66 * leg) / stride) }
}
/** How far each leg runs ahead in the stride. `side` is -1 or 1, `f` 1 in front. */
export const beat = (side: number, f: number, speed: number) =>
  (side === 1 ? Math.PI : 0) * (1 - 0.84 * smooth(4, 9, speed)) + f * (1.61 + 1.39 * smooth(1, 4, speed))

const long = ([ax, ay, az]: Point, [bx, by, bz]: Point) => Math.hypot(ax - bx, ay - by, az - bz)
const legLength = ({ fore, unit }: Frame) => (long(fore[0], fore[1]) + long(fore[1], fore[2])) / unit

/** Calls back for each foot that comes down between two strides, in metres right and ahead of the body. */
export function footfalls(frame: Frame, b: Behavior, before: number, scale: number, land: (right: number, ahead: number) => void) {
  const from = cycle(frame.unit, before, scale), to = cycle(frame.unit, b.stride, scale), turn = 2 * Math.PI
  const { contact, stride } = step(b.speed, legLength(frame))
  for (let i = 0; i < 4; i++) {
    const f = i >> 1, side = i % 2 ? 1 : -1, offset = beat(side, f, b.speed), rest = (f ? frame.fore : frame.hind)[2]
    if (Math.floor((to + offset) / turn) <= Math.floor((from + offset) / turn)) continue
    land(side * rest[0] * scale, (rest[2] + (reach(b.speed) * stride * contact * frame.unit) / 2) * scale)
  }
}

type Matrix = Float64Array
const identity = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0)
/** Turn about the joint resting at (x, y, z), which has moved to (u, v, w) in its parent. */
function turn(out: Matrix, parent: Matrix, x: number, y: number, z: number, u: number, v: number, w: number, rx: number, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz)
  const m00 = (c * e + d * b * f) * sx, m01 = (d * b * e - c * f) * sy, m02 = d * a * sz
  const m10 = a * f * sx, m11 = a * e * sy, m12 = -b * sz
  const m20 = (c * b * f - d * e) * sx, m21 = (d * f + c * b * e) * sy, m22 = c * a * sz
  const tx = u - m00 * x - m01 * y - m02 * z, ty = v - m10 * x - m11 * y - m12 * z, tz = w - m20 * x - m21 * y - m22 * z
  for (let r = 0; r < 12; r += 4) {
    const p = parent[r], q = parent[r + 1], s = parent[r + 2]
    out[r] = p * m00 + q * m10 + s * m20
    out[r + 1] = p * m01 + q * m11 + s * m21
    out[r + 2] = p * m02 + q * m12 + s * m22
    out[r + 3] = p * tx + q * ty + s * tz + parent[r + 3]
  }
}
const put = (m: Matrix, x: number, y: number, z: number, out: number[]) => {
  for (let r = 0; r < 3; r++) out[r] = m[r * 4] * x + m[r * 4 + 1] * y + m[r * 4 + 2] * z + m[r * 4 + 3]
}

/** What an animal is doing with itself, eased from one moment to the next. */
export type Carriage = {
  /** Head down to feed, 0 to 1. */
  low: number
  /** Head high to listen, and ears forward. */
  keen: number
  /** Head turned, radians. */
  look: number
  /** How far the ground under it climbs to the right and ahead, less how far the body tips with it. */
  side: number
  rise: number
  /** How steeply the body is tipped uphill, as a slope. The legs under it still stand straight up. */
  climb: number
}
export const carriage = (): Carriage => ({ low: 0, keen: 0, look: 0, side: 0, rise: 0, climb: 0 })

export type Skeleton = ReturnType<typeof skeleton>
export function skeleton(species: Mammal, frame: Frame) {
  const { unit, hips, chest, neck, nape, head, jaw, tail, ear, face, feed, nose } = frame
  const matrices = Array.from({ length: boneCount }, () => new Float64Array(12))
  const [H, C, N, P, D, J, L] = matrices as [Matrix, Matrix, Matrix, Matrix, Matrix, Matrix, Matrix]
  const legs = [0, 1, 2, 3].map((i) => {
    const f = i >> 1, side = i % 2 ? 1 : -1
    const [top, knee, ankle] = (f ? frame.fore : frame.hind).map(([x, y, z]) => [x * side, y, z] as Point)
    return {
      f, side, top, knee, ankle, thigh: long(top, knee), shin: long(knee, ankle),
      lean: Math.atan2(ankle[0] - top[0], top[1] - ankle[1]),
      thighAt: Math.atan2(knee[2] - top[2], top[1] - knee[1]), shinAt: Math.atan2(ankle[2] - knee[2], knee[1] - ankle[1]),
      bones: [0, 1, 2].map((part) => matrices[limb(i, part)]),
    }
  })
  const legUnits = legLength(frame), at = [0, 0, 0], to = [0, 0, 0]
  const bear = species === 'bear'
  // How far forward the shoulders dip to feed, then how far the neck must bend for the lips to touch.
  const dip = bear ? 0.05 : 0.12
  const down = (bend: number, reach = 0) => {
    turn(C, identity, 0, ...chest, 0, ...chest, dip)
    turn(N, C, 0, ...neck, 0, neck[0] - 0.8 * reach, neck[1] + 0.6 * reach, bend / 2)
    turn(P, N, 0, ...nape, 0, ...nape, bend / 2)
    turn(D, P, 0, ...head, 0, ...head, feed.face - face - bend - dip)
    put(D, 0, ...nose, at)
    return at[1]
  }
  const solve = (most: number, height: (x: number) => number) => {
    let low = 0, high = most
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2
      if (height(middle) > feed.height) low = middle
      else high = middle
    }
    return low
  }
  // A neck only bends so far. The withers slide forward for the rest.
  const bend = solve(1.75, (x) => down(x)), stretch = solve(0.3, (x) => down(bend, x))

  /** Writes the pose into `out`, three rows of four for each bone, starting at `offset`. */
  function pose(b: Behavior, time: number, scale: number, how: Carriage, shape: Shape, out: Float32Array, offset = 0) {
    const a = cycle(unit, b.stride, scale), gait = reach(b.speed), gallop = smooth(4, 9, b.speed), trot = smooth(1.5, 3, b.speed) * (1 - gallop)
    const alive = b.action !== 'dead', fall = alive ? 0 : smooth(0, 0.6, b.age), live = alive ? 1 : 0
    const breath = live * Math.sin(time * (2 + 3 * gallop) + b.nerve * 7), up = b.rise
    const charge = b.action === 'charge' || b.action === 'bluff'
    const bob = unit * gait * (0.021 * Math.sin(a * 2) + 0.02 * trot * Math.sin(a * 2) + gallop * 0.06 * Math.sin(a))
    const sway = gait * (1 - gallop) * Math.sin(a - 0.5)
    const slow = 1 - 0.55 * how.low
    // The trunk rides on the hips. Standing up, the whole of it swings back over them.
    const pitch = -up * 1.24 + gallop * Math.sin(a + 0.3) * 0.1
    const roll = sway * (bear ? 0.068 : 0.045)
    // On a hill the weight stays over the feet: the trunk moves uphill of them, and so nearer the ground.
    const uphill = hips[0] * 0.85 * how.climb * (1 - fall), squat = hips[0] * (Math.hypot(1, 0.6 * how.climb) - 1) * (1 - fall)
    turn(H, identity, 0, ...hips, 0.03 * unit * sway, hips[0] - squat + bob + breath * 0.004 * unit, hips[1] + uphill, pitch - gallop * 0.05 * Math.sin(a + 1.2), 0.03 * sway, roll,
      shape.trunk * (1 + 0.006 * breath), shape.trunk, 1)
    turn(C, H, 0, ...chest, 0, ...chest, gallop * 0.09 * Math.sin(a + 1.4) + dip * how.low + 0.04 * how.rise * how.low, -0.05 * sway, -1.5 * roll, 1 + 0.01 * breath)

    // Head and neck: up to listen, down to feed with small bites and slow sweeps, nodding with the walk.
    const bite = how.low * live * (0.05 * Math.sin(time * 5.2 + b.nerve * 9) * (0.6 + 0.4 * Math.sin(time * 0.9 + b.nerve * 4)))
    const nod = gait * (0.045 * (1 - gallop) * Math.sin(a * 2 - 0.55) - 0.05 * gallop * Math.sin(a - 0.23)) * slow
    const sweep = how.low * live * 0.3 * Math.sin(time * 0.37 + b.nerve * 11)
    const curve = bend * how.low * (1 - 0.7 * squat / hips[0]) + nod + 0.02 * breath * (1 - how.low) - 0.3 * how.keen + (charge ? 0.24 : 0) + up * 0.75 + (b.action === 'search' ? 0.4 : 0) + 0.35 * fall
    turn(N, C, 0, ...neck, 0, neck[0] - 0.8 * stretch * how.low, neck[1] + 0.6 * stretch * how.low, curve * 0.5, 0.35 * how.look + 0.5 * sweep, -0.5 * roll, shape.neck, 1, 1)
    turn(P, N, 0, ...nape, 0, ...nape, curve * 0.5, 0.3 * how.look + 0.5 * sweep, 0, shape.neck, 1, 1)
    const level = (feed.face - face - bend - dip) * how.low + 0.24 * how.keen - 0.8 * nod + bite + up * 0.3 - (charge ? 0.1 : 0) - 0.1 * fall
    turn(D, P, 0, ...head, 0, ...head, level, 0.35 * how.look, 0.06 * sweep, shape.head, shape.head, shape.head)
    const gape = !bear ? 0.02 + 0.02 * breath : charge ? 0.55 + 0.1 * breath : b.action === 'warn' ? 0.4 * (1 - smooth(0.26, 0.36, b.age)) : 0.03 + 0.02 * breath
    turn(J, D, 0, ...jaw, 0, ...jaw, gape)
    turn(L, H, 0, ...tail, 0, ...tail, 0.1 * gait - 0.2 * gallop, (0.12 + 0.1 * gait) * Math.sin(live * time * 1.7 + a + b.nerve * 5))
    for (const side of [0, 1]) {
      // An ear flicks now and then on its own.
      const beatAt = time * 0.31 + b.nerve * 17 + side * 0.43, flick = live * smooth(0.965, 0.98, beatAt % 1) * Math.sin(time * 31)
      const [x, y, z] = ear, s = side ? 1 : -1
      turn(matrices[7 + side], D, x * s, y, z, x * s, y, z, 0.12 * how.low, s * (0.35 * (1 - how.keen) + 0.5 * flick - 0.2), s * 0.25 * flick)
    }

    const { contact, stride } = step(b.speed, legUnits), extent = (gait * unit * stride * contact) / 2
    for (const leg of legs) {
      const { f, side, top, knee, ankle, thigh, shin, bones } = leg
      // Walk, diagonal trot and then a staggered gallop. The foot goes back at ground speed while it
      // is down and eases over the return.
      const phase = ((a + beat(side, f, b.speed)) / (2 * Math.PI)) % 1, swing = Math.max(0, (phase - contact) / (1 - contact))
      const lift = gait * Math.sin(Math.PI * swing) ** 2
      to[0] = ankle[0]
      to[2] = ankle[2] + extent * (swing ? -Math.cos(Math.PI * swing) : 1 - (2 * phase) / contact)
      to[1] = ankle[1] + lift * unit * (0.134 + gallop * 0.162) + how.side * to[0] + how.rise * to[2]
      if (up && f) {
        // Reared, the forepaws hang before the chest.
        put(C, ankle[0], ankle[1] + 0.3 * unit, ankle[2] + 0.12 * unit, at)
        for (let k = 0; k < 3; k++) to[k] += (at[k] - to[k]) * up
      }
      if (fall) {
        // Down on its side, all four legs lie on the ground.
        to[0] += (0.04 + (side > 0 ? 0.07 : 0) - frame.girth - to[0]) * fall
        to[2] += (f ? 0.1 : -0.12) * unit * fall
        to[1] += 0.14 * unit * fall
      }
      const parent = f ? C : H
      put(parent, ...top, at)
      // Reaching down, the chest sinks between the shoulder blades and the legs stay straight.
      if (f) at[1] += 0.85 * how.low * Math.max(0, top[1] - at[1])
      const dx = to[0] - at[0], dz = to[2] - at[2]
      let drop = Math.hypot(dx, to[1] - at[1])
      // The shoulder blade slides down when the leg cannot reach.
      const far = (thigh + shin) * 0.9995, most = Math.sqrt(Math.max(0.01, far * far - dz * dz))
      if (drop > most) {
        at[1] -= drop - most
        drop = most
      }
      const span = Math.max(Math.abs(thigh - shin) + 1e-3, Math.hypot(drop, dz))
      const open = Math.acos(Math.max(-1, Math.min(1, (thigh * thigh + span * span - shin * shin) / (2 * thigh * span))))
      // Fore wrists fold forward, hocks back.
      const thighAt = Math.atan2(dz, drop) + (f ? open : -open), lean = Math.atan2(dx, drop) - leg.lean
      turn(bones[0], identity, ...top, at[0], at[1], at[2], leg.thighAt - thighAt, 0, lean)
      put(bones[0], ...knee, at)
      const shinAt = Math.atan2(to[2] - at[2], at[1] - to[1])
      turn(bones[1], identity, ...knee, at[0], at[1], at[2], leg.shinAt - shinAt, 0, lean)
      // The foot stays flat on the slope while it bears, and trails when it leaves.
      turn(bones[2], identity, ...ankle, to[0], to[1], to[2], lift * (0.75 + 0.5 * gallop) - Math.atan(how.rise) * (1 - lift) + 0.3 * fall + (up && f ? 0.5 * up : 0))
    }
    for (let i = 0; i < boneCount; i++) out.set(matrices[i], offset + i * 12)
  }
  return { frame, pose, bend, stretch }
}
