import * as T from 'three'
import { boot, coat, hanging, trouserLeg } from '../cockpit/pilot'
import { altitude, clamp, smooth } from '../land'
import { casterLayer } from '../render/shadows'
import { group } from '../shapes'
import { bolt, sew } from './clothing'
import type { Grasp } from './glove'
import { arm, bone } from './hands'
import { snowshoes, type Materials } from './models'

// The pilot's own body on foot, out in the world with everything else: seen by looking down, and
// casting a shadow. It hangs from the eyes. The feet stay where they were put on the ground until
// it is their turn to step, so nothing slides however the pilot turns or stops.

/** A hand on something, in the world. */
export type Hold = { pos: T.Vector3; quat: T.Quaternion; grasp: Grasp }
export type Gait = {
  eye: T.Vector3
  yaw: number
  pitch: number
  /** The ground or whatever else is underfoot, and how far the boots go into it. */
  ground: number
  depth: number
  grounded: boolean
  vx: number
  vz: number
  /** Turns by half a circle a step: the left foot lands at odd halves, the right at even ones. */
  phase: number
  step: number // m
  shod: boolean
  /** A hand the first-person view draws: only its shadow comes from here. */
  busy: readonly [left: Hold | undefined, right: Hold | undefined]
  /** Hands on the airplane, and how far they have got there, 0 to 1. */
  brace?: readonly [left: Hold, right: Hold]
  braced: number
  /** Toward the sun. */
  sun?: T.Vector3
}

/** How far apart the footprints fall at a speed, m. */
export const stepLength = (speed: number, crouched: boolean, shod: boolean) =>
  shod ? 0.6 : crouched ? 0.4 + 0.1 * speed : 0.42 + 0.26 * speed

const thigh = 0.44, shin = 0.42, ankleUp = 0.112, ball = 0.17
const spine = 0.524 // from between the hips to the neck, as the coat is cut (cockpit/pilot.ts)
const axis = new T.Vector3(0, 0, 0.143) // the coat's own middle
const tall = 1.66, low = 1.04 // the eyes of a pilot standing and crouching
const Y = new T.Vector3(0, 1, 0)
const smoothstep = (t: number) => smooth(0, 1, t)

type Foot = {
  side: 1 | -1
  shoe: T.Group
  leg: ReturnType<typeof trouserLeg>
  hip: T.Vector3; knee: T.Vector3; ankle: T.Vector3
  /** The heel in the world, and which way the toe points. */
  x: number; z: number; yaw: number; up: number; pitch: number
  from: { x: number; z: number; yaw: number; pitch: number }
  /** How far through a step, or below 0 while it stands. */
  swing: number
}

export function walker(scene: T.Object3D, m: Materials) {
  const root = group(scene)
  root.name = 'walker'
  root.userData.pilot = true
  root.raycast = () => false
  root.visible = false
  const cloth = bolt(m.fabric)
  const torso = group(root)
  coat(torso, m.fabric, m.leather, hanging)
  sew(torso)

  const shoes = [snowshoes(m, false), snowshoes(m, false)]
  root.add(...shoes)
  const front = new T.Vector3(0, 0, -1)
  const feet = ([-1, 1] as const).map((side): Foot => {
    const shoe = boot(m.leather)
    root.add(shoe)
    // Cut with the knee eased, halfway between standing and a stride.
    const hip = new T.Vector3(side * 0.1, 0.8, 0.17), ankle = new T.Vector3(side * 0.11, ankleUp, 0.17), knee = new T.Vector3()
    hinge(hip, ankle, knee)
    const leg = trouserLeg(cloth, side, new T.Vector3(side * 0.085, 0.93, 0.17), front.clone(), hip, knee, ankle)
    root.add(leg.part)
    return { side, shoe, leg, hip, knee, ankle, x: NaN, z: NaN, yaw: 0, up: 0, pitch: 0, from: { x: 0, z: 0, yaw: 0, pitch: 0 }, swing: -1 }
  })
  const cutAt = place(0.8 + 0.05, 0.17, 0).clone().invert() // where the coat was when the trousers were cut to it

  const arms = ([-1, 1] as const).map((side) => {
    const hand = arm(m.glove, m.fabric, side, cloth)
    root.add(hand.assembly)
    hand.root.name = side < 0 ? 'Left hand' : 'Right hand'
    const shoulder = new T.Vector3(side * 0.196, 0.401, 0.13), elbow = shoulder.clone().add(new T.Vector3(side * 0.05, -0.27, 0.02))
    hand.root.position.copy(elbow).add(new T.Vector3(-side * 0.03, -0.33, -0.2))
    hand.root.rotation.set(-1, 0, 0)
    // Cut to the coat's own frame.
    hand.dress(elbow, shoulder, new T.Matrix4())
    return { side, hand, seen: true, shoulder, elbow }
  })

  // Nobody sees his own head, but the sun does.
  const head = group(root), dark = new T.MeshBasicMaterial()
  for (const [w, h, d, x, y, z] of [[0.082, 0.125, 0.1, 0, 0.0, 0.1], [0.1, 0.06, 0.115, 0, 0.075, 0.1], [0.075, 0.012, 0.075, 0, 0.055, -0.03]]) {
    const part = new T.Mesh(new T.SphereGeometry(1, 14, 10), dark)
    part.scale.set(w, h, d)
    part.position.set(x, y, z)
    part.layers.set(casterLayer)
    head.add(part)
  }
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    o.castShadow = true
    o.receiveShadow = true
    o.userData.pilot = true
  })

  /** The coat with the hips this high and far back, bowed forward from them. */
  function place(hipY: number, hipZ: number, bow: number) {
    torso.rotation.set(-bow, 0, 0)
    torso.position.copy(axis).applyQuaternion(torso.quaternion).negate()
    torso.position.y += hipY
    torso.position.z += hipZ
    torso.updateMatrix()
    return torso.matrix
  }
  /** Bend the knee forward so both bones keep their length. */
  function hinge(hip: T.Vector3, ankle: T.Vector3, knee: T.Vector3) {
    const y = ankle.y - hip.y, z = ankle.z - hip.z, x = ankle.x - hip.x
    const far = Math.min(Math.hypot(x, y, z), (thigh + shin) * 0.998), along = (thigh * thigh - shin * shin + far * far) / (2 * far)
    const out = Math.sqrt(Math.max(0, thigh * thigh - along * along)), flat = Math.hypot(y, z) || 1
    knee.copy(ankle).sub(hip).multiplyScalar(along / far).add(hip)
    // Forward, and square to the leg.
    knee.y -= out * z / flat
    knee.z += out * y / flat
  }

  const moved = new T.Matrix4(), tmp = new T.Vector3(), aim = new T.Vector3(), quat = new T.Quaternion(), facing = new T.Quaternion()
  const upper = new T.Vector3(), fore = new T.Vector3(), side3 = new T.Vector3(), basis = new T.Matrix4(), shade = new T.Vector3()
  const local = (v: T.Vector3) => v.sub(root.position).applyAxisAngle(Y, turned)
  let turned = 0, run = 0

  function stand(f: Foot, g: Gait, homeX: number, homeZ: number) {
    f.x = homeX
    f.z = homeZ
    f.yaw = g.yaw + 0.11 * f.side
    f.swing = -1
    f.up = f.pitch = 0
  }

  function walk(g: Gait, dt: number, back: number) {
    const speed = Math.hypot(g.vx, g.vz), going = g.grounded && speed > 0.3
    const sin = Math.sin(g.yaw), cos = Math.cos(g.yaw)
    // Walking, a foot is down for over half its time. Running, both are off the ground between steps.
    const down = speed < 4 ? T.MathUtils.lerp(0.6, 0.3, clamp((speed - 1.2) / 2.8)) : T.MathUtils.lerp(0.3, 0.22, clamp((speed - 4) / 2.6))
    const round = (2 * g.step) / Math.max(speed, 0.3) // s for both feet to step
    const ahead = going ? (g.vx * sin - g.vz * cos) / speed : 0
    for (const [k, f] of feet.entries()) {
      const wide = f.side * (g.shod ? 0.15 : 0.1)
      const homeX = g.eye.x + wide * cos - back * sin, homeZ = g.eye.z + wide * sin + back * cos
      if (!(Math.hypot(f.x - homeX, f.z - homeZ) < 1.6)) stand(f, g, homeX, homeZ)
      if (!g.grounded) {
        // Off the ground they trail under the body, toes down.
        const ease = 1 - Math.exp(-dt * 14)
        f.x += (homeX - f.x) * ease
        f.z += (homeZ - f.z) * ease
        f.yaw += (g.yaw + 0.05 * f.side - f.yaw) * ease
        f.pitch += (0.45 - f.pitch) * ease
        f.up += (0.05 - f.up) * ease
        f.swing = -1
        continue
      }
      const at = (((g.phase / (2 * Math.PI) + (k ? 0 : 0.5)) % 1) + 1) % 1
      if (going) {
        if (at < down) {
          f.swing = -1
          const into = at / down
          f.up = 0
          // It lands on the heel, rolls flat, and leaves on the ball.
          f.pitch = -0.24 * Math.max(0, ahead) * Math.max(0, 1 - into / 0.16) * (1 - run) + (g.shod ? 0.3 : 0.75) * Math.max(0, ahead) * smooth(0.62, 1, into) ** 1.5
          continue
        }
        if (f.swing < 0) lift(f)
        f.swing = Math.max(f.swing, (at - down) / (1 - down))
      } else if (f.swing < 0) {
        const other = feet[1 - k]
        const off = Math.hypot(f.x - homeX, f.z - homeZ), twist = Math.abs(wrap(g.yaw - f.yaw))
        f.pitch *= Math.exp(-dt * 12)
        if (other.swing < 0 && (off > 0.13 || twist > 0.6)) lift(f)
        else continue
      } else f.swing += dt / 0.32
      const u = Math.min(1, f.swing)
      // Where it will come down: under the body as it will be then, and a little ahead.
      const lead = going ? (1 - at) * round + 0.35 * down * round : 0
      const toX = homeX + g.vx * lead, toZ = homeZ + g.vz * lead, ease = smoothstep(u), arc = Math.sin(Math.PI * u)
      f.x = f.from.x + (toX - f.from.x) * ease
      f.z = f.from.z + (toZ - f.from.z) * ease
      f.yaw = f.from.yaw + wrap(g.yaw + 0.11 * f.side - f.from.yaw) * ease
      f.up = arc * ((going ? 0.05 : 0.035) + 0.2 * run + (g.shod ? 0.05 : 0) + g.depth)
      f.pitch = T.MathUtils.lerp(f.from.pitch, going ? -0.24 * Math.max(0, ahead) * (1 - run) : 0, ease) + (0.75 * run + 0.12) * arc * (going ? 1 : 0.6)
      if (f.swing >= 1) {
        f.swing = -1
        f.up = 0
      }
    }
  }
  function lift(f: Foot) {
    Object.assign(f.from, { x: f.x, z: f.z, yaw: f.yaw, pitch: f.pitch })
    f.swing = 0
  }

  function legs(g: Gait, hipY: number, hipZ: number) {
    const stride = clamp(Math.hypot(g.vx, g.vz) / 1.2) // the hips sink a little into it
    const under = altitude(g.eye.x, g.eye.z)
    moved.multiplyMatrices(torso.matrix, cutAt)
    for (const [k, f] of feet.entries()) {
      f.hip.set(f.side * 0.1, hipY - 0.05 - 0.025 * stride, hipZ)
      // On the slope, or on whatever flat thing the pilot stands on.
      const level = g.ground - g.depth + altitude(f.x, f.z) - under + f.up + (g.shod ? 0.03 : 0)
      const heel = local(tmp.set(f.x, level, f.z)).clone(), yaw = f.yaw - g.yaw
      const back = side3.set(Math.sin(-yaw), 0, Math.cos(-yaw))
      let pitch = f.pitch
      // A leg stretched out behind comes up on its toe.
      for (let i = 0; ; i++) {
        const s = Math.sin(pitch), c = Math.cos(pitch)
        f.shoe.position.copy(heel)
        if (pitch > 0) f.shoe.position.addScaledVector(back, ball * (c - 1)).y += ball * s
        f.shoe.rotation.set(-pitch, -yaw, 0, 'YXZ')
        f.ankle.set(0, ankleUp, -0.021).applyQuaternion(f.shoe.quaternion).add(f.shoe.position)
        if (i > 7 || pitch < 0 || f.shoe.position.z < hipZ || f.ankle.distanceTo(f.hip) < (thigh + shin) * 0.995) break
        pitch += 0.13
      }
      // Whatever is still too far off, the foot gives up.
      const over = f.ankle.distanceTo(f.hip) - (thigh + shin) * 0.998
      if (over > 0) {
        tmp.copy(f.hip).sub(f.ankle).setLength(over)
        f.shoe.position.add(tmp)
        f.ankle.add(tmp)
      }
      hinge(f.hip, f.ankle, f.knee)
      f.leg.pose(moved, f.hip, f.knee, f.ankle)
      const shoe = shoes[k]
      shoe.visible = g.shod
      if (g.shod) {
        shoe.position.copy(heel).addScaledVector(back, -0.11).y -= 0.016
        shoe.rotation.set(-0.3 * Math.max(0, pitch), -yaw, 0, 'YXZ')
      }
    }
  }

  function show(o: T.Object3D, seen: boolean) {
    o.traverse((part) => part.layers.set(seen ? 0 : casterLayer))
  }

  function hands(g: Gait) {
    facing.setFromAxisAngle(Y, turned)
    const speed = Math.hypot(g.vx, g.vz)
    for (const [k, a] of arms.entries()) {
      const { side, hand } = a
      a.shoulder.set(side * 0.196, 0.401, 0.13).applyMatrix4(torso.matrix)
      const busy = g.busy[k]
      if (a.seen !== !busy) show(hand.assembly, (a.seen = !busy))
      if (busy) {
        // Slid along the sunbeams its shadow falls in the same place, and never on the sleeve that is drawn.
        hand.root.position.copy(local(tmp.copy(busy.pos)))
        hand.root.quaternion.copy(facing).multiply(busy.quat)
        hand.assembly.position.copy(shade)
        a.elbow.set(side * 0.34, a.shoulder.y - 0.25, a.shoulder.z)
        hand.dress(a.elbow, a.shoulder, torso.matrix)
        continue
      }
      hand.assembly.position.set(0, 0, 0)
      // Hanging, the arm swings against the leg on its side, and bends as the pace picks up.
      const at = g.phase + (k ? 0 : Math.PI)
      const swing = 0.06 - 0.12 * run - Math.cos(at) * (0.32 + 0.3 * run) * clamp(speed / 1.6), bent = 0.24 + 1.05 * run + 0.1 * Math.max(0, swing)
      upper.set(side * 0.13, -Math.cos(swing), -Math.sin(swing)).normalize()
      fore.set(-side * (0.02 + 0.2 * run), -Math.cos(swing + bent), -Math.sin(swing + bent)).normalize()
      a.elbow.copy(a.shoulder).addScaledVector(upper, bone)
      // The back of the hand faces out and a little forward, the thumb leads.
      side3.set(1, 0, -0.35 * side).addScaledVector(fore, -(fore.x - 0.35 * side * fore.z)).normalize()
      aim.copy(fore).negate()
      basis.makeBasis(side3, tmp.crossVectors(aim, side3), aim)
      hand.root.quaternion.setFromRotationMatrix(basis)
      hand.root.position.copy(a.elbow).addScaledVector(fore, bone).sub(tmp.set(side * 0.035, -0.009, 0.118).applyQuaternion(hand.root.quaternion))
      const hold = g.brace?.[k], there = hold ? smoothstep(g.braced) : 0
      if (hold && there) {
        hand.root.position.lerp(local(tmp.copy(hold.pos)), there)
        hand.root.quaternion.slerp(quat.copy(facing).multiply(hold.quat), there)
        a.elbow.lerp(tmp.copy(a.shoulder).add(hand.root.position).multiplyScalar(0.5).add(side3.set(side * 0.16, -0.2, 0)), there)
        if (there < 0.6) hand.flex('stick', 'open', 0.4 + there)
        else hand.flex('open', hold.grasp, (there - 0.6) / 0.4)
      } else hand.flex('stick', 'open', 0.4 - 0.25 * run)
      hand.dress(a.elbow, a.shoulder, torso.matrix)
    }
  }

  return {
    root,
    /** Take it off the stage. */
    hide() {
      root.visible = false
      for (const f of feet) f.x = NaN
    },
    pose(g: Gait, dt: number) {
      root.visible = true
      turned = g.yaw
      root.position.set(g.eye.x, g.ground, g.eye.z)
      root.rotation.y = -g.yaw
      const speed = g.grounded ? Math.hypot(g.vx, g.vz) : 0
      run += (smooth(2.2, 5.2, speed) - run) * (1 - Math.exp(-dt * 8))
      const high = g.eye.y - g.ground, crouch = clamp((tall - g.depth - high) / (tall - low))
      // The chin comes down over the chest as the eyes do.
      const chin = smooth(-0.6, -1.4, g.pitch), lean = g.braced * 0.16
      const neckZ = 0.12 + 0.06 * chin, hipZ = 0.12 + 0.05 * run + 0.33 * crouch + lean
      const bow = Math.asin(clamp((hipZ - neckZ) / spine, -0.95, 0.95)), hipY = high - 0.16 - spine * Math.cos(bow)
      place(hipY, hipZ, bow)
      head.position.set(0, high, 0)
      if (g.sun) local(shade.copy(g.sun).multiplyScalar(-0.16).add(root.position))
      walk(g, dt, 0.11 + 0.025 * run + 0.24 * crouch)
      legs(g, hipY, hipZ)
      hands(g)
    },
    /** For tests: where each boot stands. */
    feet: () => feet.map(({ shoe, x, z, swing }) => ({ x, z, y: root.position.y + shoe.position.y, down: swing < 0 })),
    dispose() {
      root.removeFromParent()
      root.traverse((o) => { if (o instanceof T.Mesh) o.geometry.dispose() })
      cloth.dispose()
      dark.dispose()
    },
  }
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
export type Walker = ReturnType<typeof walker>
