import * as T from 'three'
import { progress, type Gun } from './guns'
import type { Kind } from './inventory'
import { arm } from './hands'
import { crate, jerrycan, revolver, shellModel, shotgun, toolbox, type Materials } from './models'

// The first-person view: gloved hands and whatever they hold, posed in camera space. It sways
// against the look, bobs with each step, dips on landing, kicks on each shot, aims down the
// sights, lowers when sprinting or when a wall is in the way, and plays the guns' actions.
type V3 = [number, number, number]
type Pose = { pos: V3; rot: V3 }
const pose = (pos: V3, rot: V3 = [0, 0, 0]): Pose => ({ pos, rot })

export type ViewInput = {
  camera: T.Object3D
  kind: Kind | null
  gun: Gun | null
  aim: number // 0..1, eased by the caller
  sprint: number // 0..1
  speed: number // horizontal m/s
  strafe: number // -1..1
  grounded: boolean
  vy: number
  turn: [number, number] // yaw and pitch rate, rad/s
  wall: number // distance to whatever is right in front, metres
  reach: number // 0..1, the empty hand reaching for something
  pour: number // 0..1
  hidden: boolean // binoculars up or climbing through the door
  fuel: number // 0..1 in a held jerry can
}

export function viewModel(scene: T.Scene, m: Materials) {
  const rig = new T.Group()
  rig.name = 'onfoot-viewmodel'
  scene.add(rig)
  const motion = new T.Group()
  rig.add(motion)
  const holder = new T.Group()
  motion.add(holder)
  const sg = shotgun(m),
    rv = revolver(m),
    jc = jerrycan(m),
    tb = toolbox(m),
    cr = crate(m)
  const models: Record<Kind, T.Object3D> = { shotgun: sg.root, revolver: rv.root, jerrycan: jc.root, toolbox: tb.root, crate: cr.root }
  for (const o of Object.values(models)) {
    o.visible = false
    holder.add(o)
  }
  const right = arm(m.glove, m.fabric, 1),
    left = arm(m.glove, m.fabric, -1)
  holder.add(right.assembly, left.assembly)
  // Muzzle flashes: crossed quads at each muzzle.
  const flashes = [sg.muzzle, rv.muzzle].map((muzzle) => {
    const f = new T.Group()
    for (let i = 0; i < 3; i++) {
      const q = new T.Mesh(new T.PlaneGeometry(0.16, 0.16), m.flash)
      if (i === 1) q.rotation.y = Math.PI / 2
      if (i === 2) {
        q.rotation.x = Math.PI / 2
        q.scale.setScalar(0.7)
      }
      f.add(q)
    }
    f.position.z = -0.06
    muzzle.add(f)
    return f
  })
  const loose = shellModel(m)
  holder.add(loose)
  rig.traverse((o) => {
    o.castShadow = false
    o.receiveShadow = true
    o.frustumCulled = false
  })

  // Poses in camera space: hip, aimed down the sights, sprinting.
  const poses: Record<Kind, { hip: Pose; aim: Pose; sprint: Pose }> = {
    shotgun: {
      hip: pose([0.115, -0.109, -0.256], [0.02, 0.05, 0]),
      aim: pose([0, -sg.sight, -0.3]), // eye about 25 cm behind the receiver, on the comb
      sprint: pose([0.12, -0.17, -0.24], [-0.35, 0.75, 0.35]),
    },
    revolver: {
      hip: pose([0.14, -0.114, -0.39], [0.02, 0.06, 0]),
      aim: pose([0, -rv.sight, -0.36]),
      sprint: pose([0.14, -0.26, -0.3], [-0.7, 0.35, 0.2]),
    },
    jerrycan: {
      hip: pose([0.235, -0.41, -0.45], [0.05, -0.2, 0.05]),
      aim: pose([0.235, -0.41, -0.45]),
      sprint: pose([0.27, -0.56, -0.36], [0.15, -0.2, 0.08]),
    },
    toolbox: {
      hip: pose([0.27, -0.5, -0.36], [0.05, 1.45, 0.05]),
      aim: pose([0.27, -0.5, -0.36], [0.05, 1.45, 0.05]),
      sprint: pose([0.29, -0.54, -0.34], [0.12, 1.45, 0.1]),
    },
    crate: {
      hip: pose([0, -0.42, -0.5], [0.12, 0, 0]),
      aim: pose([0, -0.42, -0.5], [0.12, 0, 0]),
      sprint: pose([0, -0.46, -0.48], [0.18, 0, 0]),
    },
  }
  const pourPose = pose([0.04, -0.2, -0.42], [-1.05, 0.1, 0.35])
  // Where the hands go on each item, in the item's frame: position and rotation.
  const grips: Record<Kind, { right: Pose; left: Pose | null }> = {
    shotgun: { right: pose([0.0, -0.03, 0.03], [-0.62, 0.34, 0.23]), left: pose([-0.005, -0.02, -0.4], [1.57, -1.04, 0]) },
    revolver: { right: pose([0.0, -0.04, 0.025], [-0.29, 0.33, 0.24]), left: pose([-0.026, -0.067, 0.018], [0.05, -0.53, -0.08]) },
    jerrycan: { right: pose([0, 0.285, 0], [Math.PI / 2, Math.PI / 2, 0]), left: null },
    toolbox: { right: pose([0, 0.152, 0], [0, -0.48, 1.57]), left: null },
    crate: { right: pose([0.3, 0.0, 0.02], [0.4, 0.5, 1.4]), left: pose([-0.3, 0.0, 0.02], [0.4, -0.5, -1.4]) },
  }

  // Springs.
  const spring = () => ({ x: 0, v: 0 })
  // Integrated in small fixed steps so a long frame cannot make a stiff spring blow up.
  const step = (s: { x: number; v: number }, target: number, k: number, damping: number, dt: number) => {
    const n = Math.ceil(dt / (1 / 240))
    const h = dt / n
    for (let i = 0; i < n; i++) {
      s.v += (-(s.x - target) * k - s.v * damping) * h
      s.x += s.v * h
    }
    return s.x
  }
  const sway = { yaw: spring(), pitch: spring() }
  const kick = { back: spring(), lift: spring(), roll: spring() }
  const dip = spring()
  let shown: Kind | null = null,
    equip = 0,
    bob = 0,
    time = 0,
    flash = 0,
    wall = 0,
    turnAngle = 0,
    shots = 0
  const a = new T.Vector3(), intoGrip = new T.Quaternion()
  function apply(o: T.Object3D, p: Pose) {
    o.position.set(...p.pos)
    o.rotation.set(...p.rot)
  }
  function blend(x: Pose, y: Pose, t: number): Pose {
    const l = (i: number, u: V3, v: V3) => u[i] + (v[i] - u[i]) * t
    return {
      pos: [l(0, x.pos, y.pos), l(1, x.pos, y.pos), l(2, x.pos, y.pos)],
      rot: [l(0, x.rot, y.rot), l(1, x.rot, y.rot), l(2, x.rot, y.rot)],
    }
  }
  const smooth = (t: number) => t * t * (3 - 2 * t)

  return {
    rig,
    shotgun: sg,
    revolver: rv,
    jerrycan: jc,
    muzzle(out: T.Vector3) {
      rig.updateMatrixWorld(true)
      return (shown === 'revolver' ? rv.muzzle : sg.muzzle).getWorldPosition(out)
    },
    port(out: T.Vector3) {
      rig.updateMatrixWorld(true)
      return sg.port.getWorldPosition(out)
    },
    spout(out: T.Vector3) {
      rig.updateMatrixWorld(true)
      return jc.spout.getWorldPosition(out)
    },
    get ready() {
      return equip > 0.85 && shown !== null
    },
    fire(kind: 'shotgun' | 'revolver') {
      const big = kind === 'shotgun'
      kick.back.v += big ? 2.2 : 1.1
      kick.lift.v += big ? 9 : 14
      kick.roll.v += (Math.random() - 0.5) * (big ? 4 : 3)
      flash = 0.05
      if (kind === 'revolver') shots++
      for (const f of flashes) f.rotation.z = Math.random() * Math.PI
    },
    land(speed: number) {
      dip.v -= Math.min(1.6, speed * 0.2)
    },
    update(dt: number, s: ViewInput) {
      time += dt
      rig.position.copy(s.camera.position)
      rig.quaternion.copy(s.camera.quaternion)
      // Swap what is held: lower the old thing, then raise the new one.
      const target = s.hidden ? null : s.kind
      if (target !== shown) {
        equip -= dt / 0.16
        if (equip <= 0) {
          equip = 0
          if (shown) models[shown].visible = false
          shown = target
          if (shown) models[shown].visible = true
        }
      } else if (shown) equip = Math.min(1, equip + dt / 0.24)
      const lowered = 1 - smooth(Math.max(0, equip))
      rig.visible = shown !== null || s.reach > 0.01
      // Base pose for the held thing.
      let p: Pose = pose([0.2, -0.55, -0.3])
      if (shown) {
        const set = poses[shown]
        p = blend(blend(set.hip, set.aim, smooth(s.aim)), set.sprint, smooth(s.sprint) * (1 - s.aim))
        if (shown === 'jerrycan') p = blend(p, pourPose, smooth(s.pour))
      }
      // Gun actions.
      const g = s.gun
      let roll = 0,
        lift = 0,
        shift = 0,
        leftAway = 0
      loose.visible = false
      if (g?.kind === 'shotgun' && shown === 'shotgun') {
        const t = progress(g)
        sg.pump.position.z = g.phase === 'pump' ? 0.085 * Math.sin(Math.PI * Math.min(1, t * 1.15)) : 0
        const rolled = g.phase === 'reloadIn' ? smooth(t) : g.phase === 'insert' ? 1 : g.phase === 'reloadOut' ? 1 - smooth(t) : 0
        roll = -0.55 * rolled
        lift = 0.035 * rolled
        shift = -0.04 * rolled
        leftAway = rolled
        if (g.phase === 'insert') {
          // The left hand brings a shell up from the belt and thumbs it into the loading port.
          const k = smooth(Math.min(1, t * 1.6))
          loose.visible = t < 0.7
          loose.position.set(-0.01 + (1 - k) * -0.07, -0.035 - (1 - k) * 0.14, -0.2 + (1 - k) * 0.08)
          loose.rotation.set(Math.PI / 2 - 0.3, 0, 0)
        }
        for (const [i, shell] of sg.saddle.entries()) shell.visible = i < Math.min(6, g.reserve)
        for (const o of sg.stock) o.visible = s.aim < 0.6
      }
      if (g?.kind === 'revolver' && shown === 'revolver') {
        const t = progress(g)
        const swing = g.phase === 'open' ? smooth(t) : g.phase === 'eject' || g.phase === 'load' ? 1 : g.phase === 'close' ? 1 - smooth(t) : 0
        rv.crane.rotation.z = swing * 1.3
        roll = 0.5 * swing
        shift = -0.07 * swing
        leftAway = swing
        if (g.phase === 'eject') lift = 0.05 * Math.sin(Math.PI * t)
        const tilt = g.phase === 'eject' ? 0.9 * Math.sin(Math.PI * t) : g.phase === 'load' ? -0.45 * Math.sin(Math.PI * t) : 0
        p.rot[0] += tilt
        // The hammer draws back and the cylinder turns as the trigger is pulled.
        rv.hammer.rotation.x = g.phase === 'recoil' && progress(g) < 0.3 ? -0.5 : 0
        turnAngle += ((shots * Math.PI) / 3 - turnAngle) * Math.min(1, dt * 30)
        rv.cylinder.rotation.z = turnAngle
        for (const [i, c] of rv.chambers.entries()) {
          const j = (((i - shots) % 6) + 6) % 6
          const live = j < g.live,
            spent = j >= 6 - g.spent
          c.round.visible = live || spent
          c.nose.visible = live
        }
      }
      p.rot[2] += roll
      p.pos[1] += lift
      p.pos[0] += shift
      // Something right in front: the muzzle comes up and back instead of going through it.
      const blocked = shown === 'shotgun' || shown === 'revolver' ? Math.max(0, Math.min(1, (0.85 - s.wall) / 0.5)) : 0
      wall += (blocked - wall) * Math.min(1, dt * 10)
      p.pos[2] += 0.1 * wall
      p.pos[1] -= 0.04 * wall
      p.rot[0] += 0.75 * wall
      // Lowered while switching.
      p.pos[1] -= 0.32 * lowered
      p.rot[0] -= 0.7 * lowered
      apply(holder, p)

      // Motion: sway against the look, bob with the stride, kick, landing dip.
      const steady = 1 - 0.8 * s.aim
      step(sway.yaw, Math.max(-0.07, Math.min(0.07, -s.turn[0] * 0.014)) * steady, 160, 18, dt)
      step(sway.pitch, Math.max(-0.06, Math.min(0.06, s.turn[1] * 0.014)) * steady, 160, 18, dt)
      const pace = s.grounded ? Math.min(1.6, s.speed / 4) : 0
      bob += dt * s.speed * (Math.PI / (s.sprint > 0.5 ? 0.95 : 0.72))
      const bx = Math.sin(bob) * 0.011 * pace * steady,
        by = -Math.abs(Math.cos(bob)) * 0.014 * pace * steady
      const breathe = Math.sin(time * 1.5) * 0.0015 * (1 - 0.6 * s.aim)
      step(kick.back, 0, 260, 20, dt)
      step(kick.lift, 0, 220, 17, dt)
      step(kick.roll, 0, 200, 16, dt)
      step(dip, 0, 90, 11, dt)
      const air = s.grounded ? 0 : Math.max(-0.03, Math.min(0.03, -s.vy * 0.006))
      motion.position.set(bx, by + breathe + dip.x * 0.06 + air, kick.back.x * 0.03)
      motion.rotation.set(sway.pitch.x + kick.lift.x * 0.012, sway.yaw.x, -s.strafe * 0.03 * steady + kick.roll.x * 0.01 + bx * 1.5)

      // Hands.
      right.root.visible = left.root.visible = false
      if (shown) {
        const grip = grips[shown]
        const o = models[shown]
        right.root.visible = true
        place(right.root, o, grip.right)
        if (grip.left) {
          left.root.visible = true
          if (shown === 'shotgun') {
            const lp = { pos: [grip.left.pos[0], grip.left.pos[1], grip.left.pos[2] + sg.pump.position.z] as V3, rot: grip.left.rot }
            place(left.root, o, leftAway > 0 ? blend(lp, pose([-0.06, -0.2, -0.1], [0.4, -0.3, 1.8]), leftAway) : lp)
            if (loose.visible) left.root.position.copy(loose.position).add(a.set(-0.01, -0.03, 0.02))
          } else if (shown === 'revolver') {
            place(left.root, o, leftAway > 0 ? blend(grip.left, pose([-0.06, -0.08, -0.05], [0.3, -0.6, 1.2]), leftAway) : grip.left)
          } else place(left.root, o, grip.left)
        }
      } else if (s.reach > 0.01) {
        // Empty hand reaching for what the player is looking at.
        right.root.visible = true
        const r = smooth(s.reach)
        apply(right.root, blend(pose([0.22, -0.5, -0.3], [0.6, 0.4, -0.3]), pose([0.12, -0.2, -0.36], [0.56, -0.06, 1.86]), r))
        holder.position.set(0, 0, 0)
        holder.rotation.set(0, 0, 0)
      }
      // Anchor the elbows below the view while each wrist follows the held item.
      intoGrip.copy(holder.quaternion).invert()
      for (const limb of [right, left]) {
        const side = limb === right ? 1 : -1
        const elbow = a.set(0.29 * side, -0.315, 0.018).sub(holder.position).applyQuaternion(intoGrip)
        if (limb.root.visible) {
          if (!shown) limb.flex('stick', 'open', smooth(s.reach))
          else limb.flex(shown === 'jerrycan' ? 'handle' : 'stick')
        }
        limb.dress(elbow)
      }
      // Jerry can fuel slosh shows as the can's heft: a fuller can rides lower.
      if (shown === 'jerrycan') holder.position.y -= 0.03 * s.fuel
      flash = Math.max(0, flash - dt)
      m.flash.opacity = flash > 0 ? 0.95 : 0
      for (const f of flashes) f.visible = flash > 0
    },
    dispose() {
      scene.remove(rig)
      rig.traverse((o) => (o as T.Mesh).geometry?.dispose())
    },
  }
  // Puts a hand at a grip given in the held item's own frame.
  function place(hand: T.Object3D, item: T.Object3D, g: Pose) {
    a.set(...g.pos).applyEuler(item.rotation).add(item.position)
    hand.position.copy(a)
    hand.rotation.set(...g.rot)
  }
}
export type ViewModel = ReturnType<typeof viewModel>
