import * as T from 'three'
import { smooth as ease, clamp } from '../land'
import type { Grasp } from './glove'
import { progress, type Gun } from './guns'
import type { Kind as Carried } from './inventory'
import { arm } from './hands'
import { casterLayer } from '../render/shadows'
import { crate, jerrycan, revolver, shellModel, shotgun, shovel, toolbox, type Materials } from './models'

// The first-person view: gloved hands and whatever they hold, posed in camera space. It sways
// against the look, bobs with each step, dips on landing, kicks on each shot, aims down the
// sights, lowers when sprinting or when a wall is in the way, and plays the guns' actions.
type V3 = [number, number, number]
type Pose = { pos: V3; rot: V3 }
const pose = (pos: V3, rot: V3 = [0, 0, 0]): Pose => ({ pos, rot })

// An armful of wood, the boards and the snowshoes are carried the way freight is.
export const asFreight = ['firewood', 'planks', 'snowshoes'] as const
export type Kind = Exclude<Carried, (typeof asFreight)[number]>

export type ViewInput = {
  camera: T.Object3D
  kind: Kind | null
  gun: Gun | null
  aim: number // 0..1, already eased by the caller (a fast ease-out)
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
  stroke?: number // 0..1 through a stroke of the shovel, 0 at rest
  stride?: number // how far one step carries, metres
  sun?: T.Vector3 // toward it
}

export function viewModel(scene: T.Scene, m: Materials) {
  const rig = Object.assign(new T.Group(), { viewFov: undefined as number | undefined })
  rig.name = 'onfoot-viewmodel'
  rig.visible = false
  rig.raycast = () => false
  scene.add(rig)
  const motion = new T.Group()
  rig.add(motion)
  const holder = new T.Group()
  motion.add(holder)
  const sg = shotgun(m, true),
    rv = revolver(m),
    jc = jerrycan(m),
    tb = toolbox(m),
    cr = crate(m),
    sh = shovel(m)
  // A job's freight comes in many shapes: whichever load is in the hands is copied in here (carry).
  const freight = new T.Group()
  freight.name = 'Freight'
  const models: Record<Kind, T.Object3D> = { shotgun: sg.root, revolver: rv.root, jerrycan: jc.root, toolbox: tb.root, crate: cr.root, shovel: sh.root, freight }
  for (const o of Object.values(models)) {
    o.visible = false
    holder.add(o)
  }
  const right = arm(m.glove, m.fabric, 1),
    left = arm(m.glove, m.fabric, -1)
  holder.add(right.assembly, left.assembly)
  right.root.name = 'Right glove'
  left.root.name = 'Left glove'
  // Muzzle flashes: crossed quads at each muzzle.
  const flashes = [sg.muzzle, rv.muzzle].map((muzzle) => {
    const f = new T.Group()
    for (let i = 0; i < 3; i++) {
      const q = new T.Mesh(new T.PlaneGeometry(0.235, 0.235), m.flash)
      if (i === 1) q.rotation.y = Math.PI / 2
      if (i === 2) {
        q.rotation.x = Math.PI / 2
        q.scale.setScalar(0.7)
      }
      f.add(q)
    }
    f.position.z = -0.075
    f.userData.flash = true
    muzzle.add(f)
    return f
  })
  const loose = shellModel(m)
  loose.name = 'Loose shell'
  holder.add(loose)
  // One instanced draw for the incoming rounds, including partial refills.
  const loader = new T.Group()
  loader.name = 'Loader'
  const cap = new T.Mesh(new T.LatheGeometry([
    [0, -16], [20, -16], [22, -14], [22, 0], [20, 2], [9, 2],
    [9, 17], [11, 18], [11, 26], [9, 28], [0, 28],
  ].map(([r, y]) => new T.Vector2(r / 1000, y / 1000)), 24), m.parkerized)
  cap.rotation.x = Math.PI / 2
  // Own material clone so this InstancedMesh doesn't flip m.brass's instancing flag every frame.
  const cartridgeBrass = m.brass.clone()
  const cartridges = new T.InstancedMesh(new T.CylinderGeometry(0.0056, 0.0056, 0.04, 12), cartridgeBrass, 6)
  const instance = new T.Matrix4().makeRotationX(Math.PI / 2)
  loader.add(cap)
  holder.add(loader, cartridges)
  rig.traverse((o) => {
    o.castShadow = false
    o.receiveShadow = true
    o.frustumCulled = false
  })
  // What is held shades the ground through stand-ins slid down the sunbeams, which leaves the shadow where it was and
  // keeps the coarse shadow map off the thing itself. The arms' shadows come from the body (./walker).
  const shade = new T.Group()
  shade.matrixAutoUpdate = false
  rig.add(shade)
  function standIn(o: T.Object3D) {
    const copy = o.clone(), flash: T.Object3D[] = []
    copy.traverse((part) => {
      if (part.userData.flash) flash.push(part)
      part.layers.set(casterLayer)
      part.castShadow = true
      part.receiveShadow = false
    })
    for (const f of flash) f.removeFromParent()
    return copy
  }
  const standIns = Object.fromEntries(Object.entries(models).map(([kind, o]) => {
    const copy = standIn(o)
    shade.add(copy)
    return [kind, copy]
  })) as Record<Kind, T.Object3D>

  // Poses in camera space: hip, aimed down the sights, sprinting.
  const poses: Record<Kind, { hip: Pose; aim: Pose; sprint: Pose }> = {
    shotgun: {
      hip: pose([0.211, -0.164, -0.528], [-0.012, 0.19, -0.085]),
      aim: pose([0, -sg.sight, -0.365]),
      sprint: pose([0.185, -0.19, -0.57], [-0.19, 0.85, 0.34]),
    },
    revolver: {
      hip: pose([0.15, -0.145, -0.475], [-0.04, 0.285, -0.09]),
      aim: pose([0, -rv.sight, -0.57]),
      sprint: pose([0.16, -0.194, -0.475], [-0.31, 0.58, 0.25]),
    },
    jerrycan: {
      hip: pose([0.235, -0.41, -0.45], [0.05, -0.2, 0.05]),
      aim: pose([0.235, -0.41, -0.45]),
      sprint: pose([0.27, -0.56, -0.36], [0.15, -0.2, 0.08]),
    },
    toolbox: {
      hip: pose([0.235, -0.302, -0.505], [0.05, 1.45, 0.05]),
      aim: pose([0.235, -0.302, -0.505], [0.05, 1.45, 0.05]),
      sprint: pose([0.26, -0.38, -0.46], [0.12, 1.45, 0.1]),
    },
    crate: {
      hip: pose([0, -0.36, -0.61], [0.12, 0, 0]),
      aim: pose([0, -0.36, -0.61], [0.12, 0, 0]),
      sprint: pose([0, -0.46, -0.48], [0.18, 0, 0]),
    },
    shovel: {
      hip: pose([-0.04, -0.29, -0.85], [-0.1, 0.67, 0.25]),
      aim: pose([-0.04, -0.29, -0.85], [-0.1, 0.67, 0.25]),
      sprint: pose([-0.02, -0.36, -0.78], [0.05, 0.95, 0.35]),
    },
    freight: { hip: pose([0, 0, 0]), aim: pose([0, 0, 0]), sprint: pose([0, 0, 0]) }, // set by carry()
  }
  // A stroke: driven in ahead of the feet, lifted loaded, and thrown off to the left.
  const strokes: [at: number, Pose][] = [
    [0, poses.shovel.hip],
    [0.2, pose([0.0, -0.34, -0.8], [-0.5, 0.45, 0.1])],
    [0.42, pose([0.0, -0.5, -0.92], [-0.82, 0.24, 0])],
    [0.62, pose([-0.01, -0.31, -0.84], [-0.2, 0.42, 0])],
    [0.8, pose([-0.08, -0.27, -0.8], [0.02, 0.85, 0.75])],
    [1, poses.shovel.hip],
  ]
  function digging(t: number) {
    const i = Math.max(1, strokes.findIndex(([at]) => at >= t))
    const [from, a] = strokes[i - 1], [to, b] = strokes[i]
    return blend(a, b, smooth((t - from) / (to - from)))
  }
  const pourPose = pose([0.04, -0.2, -0.42], [-1.05, 0.1, 0.35])
  // All grips live in the item's frame. The hand origin is the centre
  // of the object inside the fingers, not the wrist.
  const halfPi = Math.PI / 2
  const carry: V3 = [halfPi, halfPi, 0]
  const cradle: V3 = [-halfPi, -halfPi + 0.25, 0]
  type Hold = Pose & { grasp: Grasp }
  const hold = (grasp: Grasp, pos: V3, rot: V3): Hold => ({ grasp, pos, rot })
  const grips: Record<Kind, { right: Hold; left?: Hold }> = {
    shotgun: {
      right: hold('wrist', [0.003, -0.041, -0.023], [-0.34, 0.19, -0.06]),
      left: hold('forend', sg.support.getWorldPosition(new T.Vector3()).toArray(), cradle),
    },
    revolver: {
      right: hold('pistol', [0.002, -0.033, 0.018], [-0.12, 0.19, 0.02]),
      left: hold('cup', [0.008, -0.051, 0.02], [-0.12, -0.20, 0.015]),
    },
    jerrycan: { right: hold('handle', jc.handle.position.toArray(), carry) },
    toolbox: { right: hold('toolbox', tb.grip.position.toArray(), [0, 0, halfPi]) },
    crate: {
      right: hold('rope', cr.handles[1].position.toArray(), carry),
      left: hold('rope', cr.handles[0].position.toArray(), [halfPi, -halfPi, 0]),
    },
    shovel: { right: hold('toolbox', sh.handle.position.toArray(), [0, 0, halfPi]), left: hold('toolbox', sh.support.position.toArray(), cradle) },
    freight: { right: hold('rope', [0, 0, 0], carry), left: hold('rope', [0, 0, 0], [halfPi, -halfPi, 0]) },
  }
  let freightWidth = 0.29, over = false
  const belt = pose([0.34, -0.254, -0.137], [-halfPi, -Math.PI, 0])
  const refill = pose([-0.21, -0.34, 0.058], [1.2, -0.174, 0.38])
  const loaderOffset = new T.Vector3(0, 0.035, -0.06).applyEuler(new T.Euler(...refill.rot))
  const reaching = pose([0.13, -0.17, -0.46], [0.56, -0.06, 1.86])
  const rest = pose([0.22, -0.5, -0.3], [0.6, 0.4, -0.3])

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
  const dip = spring(), stride = spring()
  let shown: Kind | null = null,
    equip = 0,
    bob = 0,
    time = 0,
    flash = 0,
    wall = 0,
    turnAngle = 0,
    shots = 0
  const rotation = new T.Quaternion(), angles = new T.Euler()
  let action: Gun | null = null
  let dropping = false, reach = 0
  let interrupted: { pose: Pose; amount: number; time: number } | undefined
  const a = new T.Vector3(), intoGrip = new T.Quaternion(), slid = new T.Matrix4(), turned = new T.Quaternion()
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
  const smooth = (t: number) => ease(0, 1, t)

  return {
    rig,
    shotgun: sg,
    revolver: rv,
    jerrycan: jc,
    // Smoke and loose cases continue in the world pass. Match the
    // attachment's screen position across lenses at its current depth.
    effectPoint(anchor: T.Object3D, camera: T.Camera) {
      const point = anchor.getWorldPosition(new T.Vector3())
      if (rig.viewFov && camera instanceof T.PerspectiveCamera) {
        const ratio = Math.tan(camera.getEffectiveFOV() * Math.PI / 360) / Math.tan(rig.viewFov * Math.PI / 360)
        rig.worldToLocal(point)
        point.x *= ratio
        point.y *= ratio
        rig.localToWorld(point)
      }
      return point
    },
    spout(out: T.Vector3) {
      rig.updateMatrixWorld(true)
      return jc.spout.getWorldPosition(out)
    },
    get empty() { return shown === null },
    /** Whether this draws the left and the right hand, and where they are in the world as of the last `updateMatrixWorld`. */
    hands: [left.root, right.root] as const,
    get ready() {
      return equip > 0.85 && shown !== null && !dropping
    },
    // Puts a copy of a load in the hands, sized by its half extents (x across, y up, z along),
    // held low in front with a hand on each side and its long side across.
    carry(load: T.Object3D | null, extents: V3 = [0, 0, 0]) {
      freight.clear()
      standIns.freight.clear()
      if (!load) return
      const copy = load.clone()
      const turn = extents[2] > extents[0]
      const half: V3 = turn ? [extents[2], extents[1], extents[0]] : extents
      copy.position.set(0, 0, 0)
      copy.rotation.set(0, turn ? Math.PI / 2 : 0, 0)
      copy.visible = true // a load from the belly pod was hidden there
      copy.traverse((o) => {
        o.castShadow = false
        o.receiveShadow = true
        o.frustumCulled = false
      })
      freight.add(copy)
      standIns.freight.add(standIn(copy))
      const [x, y, z] = half
      const set = poses.freight
      // Flat things are held out where the hands on them show; a tall one stays low, out of the way.
      const flat = 1 - ease(0.05, 0.15, y)
      set.hip = set.aim = pose([0, -0.3 - y + 0.09 * flat, -0.36 - z - 0.12 * flat], [0.1 + 0.12 * flat, 0, 0])
      set.sprint = pose([0, -0.36 - y, -0.32 - z - 0.1 * flat], [0.18, 0, 0])
      // Gloves on the sides, low down under the load's weight; a long load is held near its middle.
      const reach = Math.min(x, 0.36)
      const { right, left } = grips.freight
      right.pos = [reach, -0.5 * y, 0]
      left!.pos = [-reach, -0.5 * y, 0]
      right.rot = carry
      left!.rot = [halfPi, -halfPi, 0]
      right.grasp = left!.grasp = 'rope'
      // Or, where it runs on past them, over the top with the fingers round the far edge.
      over = x > reach + 0.1
      if (over) {
        for (const [hand, side] of [[right, 1], [left!, -1]] as const) {
          hand.pos = [side * 0.24, y - 0.004, 0.012 - z]
          hand.rot = [-0.12, 0, side * halfPi]
          hand.grasp = 'sill'
        }
      }
      freightWidth = Math.max(0.29, reach + 0.15)
      // Some things say for themselves where they are held.
      copy.updateMatrixWorld(true)
      const inverse = freight.matrixWorld.clone().invert()
      for (const [hand, name] of [[right, 'Right hold'], [left!, 'Left hold']] as const) {
        const at = copy.getObjectByName(name)
        if (!at) continue
        const place = inverse.clone().multiply(at.matrixWorld)
        hand.pos = new T.Vector3().setFromMatrixPosition(place).toArray()
        const { x, y, z } = new T.Euler().setFromRotationMatrix(place)
        hand.rot = [x, y, z]
        hand.grasp = 'post'
      }
    },
    drop() {
      if (!shown) return
      dropping = true
      models[shown].visible = false
    },
    // The kick lands on the frame of the shot and is mostly gone within a fifth of a second.
    fire(kind: 'shotgun' | 'revolver') {
      const big = kind === 'shotgun'
      kick.back.v += big ? 3.1 : 1.55
      kick.lift.v += big ? 12.5 : 19.5
      kick.roll.v += (Math.random() - 0.5) * (big ? 5.5 : 4.2)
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
      if (target !== shown || dropping) {
        equip -= dt / 0.16
        if (equip <= 0) {
          equip = 0
          if (shown) models[shown].visible = false
          dropping = false
          action = null
          interrupted = undefined
          shown = target
          if (shown) models[shown].visible = true
        }
      } else if (shown) equip = Math.min(1, equip + dt / 0.24)
      const lowered = 1 - smooth(Math.max(0, equip))
      // Let a reaching hand withdraw into the pickup instead of snapping
      // to a closed grip at the bottom of the frame.
      if (!shown) reach = s.hidden ? Math.max(0, reach - dt * 6) : Math.min(s.reach, reach + dt * 7)
      else if (equip >= 0.58) reach = 0
      rig.visible = shown !== null || reach > 0.01
      const armed = shown === 'shotgun' || shown === 'revolver'
      rig.viewFov = armed ? 52 : undefined
      // Base pose for the held thing.
      let p: Pose = pose([0.2, -0.55, -0.3])
      if (shown) {
        const set = poses[shown]
        p = blend(blend(set.hip, set.aim, s.aim), set.sprint, smooth(s.sprint) * (1 - s.aim))
        if (shown === 'jerrycan') p = blend(p, pourPose, smooth(s.pour))
        if (shown === 'shovel' && s.stroke) p = digging(s.stroke)
      }
      // Keep the outgoing item's last pose while Y changes the inventory.
      if (s.gun?.kind === shown) action = s.gun
      const g = action
      const grip = shown && grips[shown]
      let support: Pose | undefined = grip?.left
      let away = 0, grasp: Grasp = 'open'
      loose.visible = loader.visible = cartridges.visible = false
      if (g?.kind === 'shotgun' && shown === 'shotgun') {
        const t = clamp(progress(g))
        const stroke = g.phase === 'pump' ? Math.sin(Math.PI * ease(0, 0.92, t)) : 0
        sg.pump.position.z = 0.085 * stroke
        sg.slide.position.z = stroke * 0.063
        const held = grips.shotgun.left!
        const pump = pose([held.pos[0], held.pos[1], held.pos[2] + sg.pump.position.z], cradle)
        away = g.phase === 'reloadIn' ? smooth(t) : g.phase === 'insert' ? 1 : g.phase === 'reloadOut' ? 1 - smooth(t) : 0
        grasp = 'shell'
        support = blend(pump, belt, away)
        support.pos[1] -= 0.082 * Math.sin(away * Math.PI)
        if (g.phase === 'insert') {
          // Bring each shell from below frame. The hand follows it to the
          // port, then unrolls and returns to the same point for the next.
          const up = ease(0, 0.48, t)
          const seat = ease(0.48, 0.73, t)
          const down = ease(0.73, 1, t)
          const load = pose([0.012, -0.104 + 0.029 * seat, -0.14 - 0.048 * seat], belt.rot)
          support = blend(belt, load, up * (1 - down))
          loose.visible = !dropping && seat < 1
          loose.position.set(...support.pos)
          loose.position.x -= 0.012
          loose.position.y += 0.06 + 0.01 * ease(0.6, 0.73, t)
          loose.position.z -= 0.025
          loose.rotation.x = -halfPi
        }
        // Firing can end a reload at any point. Preserve the last pose
        // and its actual amount of curl rather than blending it twice.
        if (g.phase === 'insert' || g.phase === 'reloadIn' || g.phase === 'reloadOut') {
          interrupted = { pose: support, amount: away, time: 0 }
        } else if (interrupted) {
          interrupted.time += dt
          const remaining = 1 - ease(0, 0.15, interrupted.time)
          away = interrupted.amount * remaining
          support = blend(pump, interrupted.pose, remaining)
          if (!remaining) interrupted = undefined
        }
        p = blend(p, pose([0.17, -0.065, -0.53], [0.08, 0.52, -1.12]), away)
        for (const [i, shell] of sg.saddle.entries()) shell.visible = i < Math.min(6, g.reserve)
      }
      if (g?.kind === 'revolver' && shown === 'revolver') {
        const t = clamp(progress(g))
        const swing = g.phase === 'open' ? smooth(t) : g.phase === 'eject' || g.phase === 'load' ? 1 : g.phase === 'close' ? 1 - smooth(t) : 0
        const center = rv.swing(swing)
        p = blend(p, pose([0.09, -0.065, -0.52], [-0.31, -0.32, 0.04]), swing)
        if (g.phase === 'eject') p.rot[0] += 0.85 * Math.sin(Math.PI * t)
        rv.hammer.rotation.x = g.phase === 'recoil' ? 0.65 * Math.sin(Math.PI * ease(0, 0.52, t)) : 0
        turnAngle += ((shots * Math.PI) / 3 - turnAngle) * Math.min(1, dt * 30)
        rv.cylinder.rotation.z = turnAngle
        away = swing
        const inHand = ease(0, 0.57, t)
        const release = ease(0.64, 1, t)
        const seated = g.phase === 'load' && t >= 0.64
        const count = Math.min(6 - g.live, g.reserve)
        let n = 0
        for (const [i, c] of rv.chambers.entries()) {
          const j = (((i - shots) % 6) + 6) % 6
          const live = j < g.live
          const add = j >= g.live && j < g.live + count
          c.round.visible = live || j >= 6 - g.spent
          c.nose.visible = live
          if (g.phase === 'load' && add)
            cartridges.setMatrixAt(n++, instance.setPosition(c.round.position.x, c.round.position.y, -0.036))
        }
        // Thumb and index close around the knob on the back of the loader.
        // The same low point ends the ejection and starts the refill.
        const dock = pose([center.x - loaderOffset.x, center.y - loaderOffset.y,
          center.z + 0.06 - loaderOffset.z], refill.rot)
        const atBelt = g.phase === 'eject' ? ease(0, 0.87, t)
          : g.phase === 'load' ? 1 - inHand + release : g.phase === 'close' ? 1 : 0
        const load = blend(dock, refill, atBelt)
        if (g.phase === 'load') {
          load.pos[2] += 0.093 * (1 - ease(0.45, 0.64, t)) * inHand
          loader.visible = !dropping
          loader.position.set(...load.pos).add(loaderOffset)
          loader.position.z -= 0.02
          loader.rotation.z = rv.crane.rotation.z + turnAngle
          // Leave the brass in the drum while the empty loader withdraws.
          // The regular chamber meshes take over on the next phase.
          cartridges.visible = loader.visible && n > 0
          if (seated) cartridges.position.copy(center).z += 0.039
          else cartridges.position.copy(loader.position)
          cartridges.rotation.z = loader.rotation.z
          cartridges.count = n
          cartridges.instanceMatrix.needsUpdate = true
        }
        grasp = 'loader'
        support = blend(grips.revolver.left!, load, swing)
        support.pos[0] -= 0.045 * Math.sin(swing * Math.PI)
      }
      // Something right in front: the muzzle comes up and back instead of going through it.
      const blocked = armed ? clamp((0.85 - s.wall) / 0.5) : 0
      wall += (blocked - wall) * Math.min(1, dt * 10)
      p.pos[2] += 0.035 * wall
      p.pos[1] -= 0.04 * wall
      p.rot[0] += 0.75 * wall
      // Lowered while switching.
      p.pos[1] -= 0.56 * lowered
      p.rot[0] -= 0.7 * lowered
      if (shown === 'jerrycan') p.pos[1] -= 0.03 * s.fuel
      apply(holder, p)

      // Motion: sway against the look, bob with the stride, kick, landing dip.
      // Suppress even residual spring velocity at the eye. Only recoil
      // should move the sights away from the centre of the image.
      const steady = armed ? 1 - smooth(s.aim) : 1 - 0.8 * s.aim
      const lag = armed ? -0.007 : 0.014 * steady
      const speed = s.grounded ? Math.min(1.6, s.speed / 4) : 0
      let bx: number, by: number
      if (armed) {
        step(sway.yaw, T.MathUtils.clamp(-s.turn[0] * lag, -0.04, 0.04), 190, 23, dt)
        step(sway.pitch, T.MathUtils.clamp(s.turn[1] * lag, -0.035, 0.035), 190, 23, dt)
        const pace = step(stride, speed, 180, 24, dt)
        bob += dt * s.speed * Math.PI / (s.stride ?? 0.72 + 0.23 * s.sprint)
        bx = Math.sin(bob) * 0.007 * pace * steady
        by = Math.cos(2 * bob) * -0.0045 * pace * steady
      } else {
        step(sway.yaw, T.MathUtils.clamp(-s.turn[0] * lag, -0.07, 0.07), 160, 18, dt)
        step(sway.pitch, T.MathUtils.clamp(s.turn[1] * lag, -0.06, 0.06), 160, 18, dt)
        bob += dt * s.speed * Math.PI / (s.stride ?? (s.sprint > 0.5 ? 0.95 : 0.72))
        bx = Math.sin(bob) * 0.011 * speed * steady
        by = -Math.abs(Math.cos(bob)) * 0.014 * speed * steady
      }
      const breathe = Math.sin(time * 1.5) * 0.0015 * (armed ? steady : 1 - 0.6 * s.aim)
      step(kick.back, 0, 520, 34, dt)
      step(kick.lift, 0, 440, 31, dt)
      step(kick.roll, 0, 400, 30, dt)
      step(dip, 0, 90, 11, dt)
      const air = s.grounded ? 0 : Math.max(-0.03, Math.min(0.03, -s.vy * 0.006))
      const drift = armed ? steady : 1
      motion.position.set(bx, by + breathe + (dip.x * 0.06 + air) * drift, kick.back.x * 0.13)
      motion.rotation.set(sway.pitch.x * drift + kick.lift.x * 0.075, sway.yaw.x * drift,
        -s.strafe * (armed ? 0.015 : 0.03) * steady + kick.roll.x * 0.01 + bx * 1.5)

      // The elbows stay below the eye. Item, glove and action all share
      // one parent, so recoil, sway and ADS cannot separate contacts.
      right.root.visible = !!grip || reach > 0.01
      left.root.visible = !!support
      if (grip) {
        apply(right.root, grip.right)
        const pull = reach > 0 ? 1 - ease(0, 0.58, equip) : 0
        if (pull) {
          const pickup = blend(rest, reaching, smooth(reach))
          intoGrip.copy(holder.quaternion).invert()
          right.root.position.lerp(a.set(...pickup.pos).sub(holder.position).applyQuaternion(intoGrip), pull)
          intoGrip.multiply(rotation.setFromEuler(angles.set(...pickup.rot)))
          right.root.quaternion.slerp(intoGrip, pull)
        }
        if (pull > 0.5) right.flex('stick', 'open', smooth(reach) + (1 - smooth(reach)) * (2 - 2 * pull))
        else right.flex(grip.right.grasp, 'open', dropping ? lowered : 2 * pull)
        if (support && grip.left) {
          apply(left.root, support)
          if (dropping && away === 0) left.flex(grip.left.grasp, 'open', lowered)
          else left.flex(grip.left.grasp, grasp, away)
        }
      } else {
        apply(holder, pose([0, 0, 0]))
        if (right.root.visible) {
          apply(right.root, blend(rest, reaching, smooth(reach)))
          right.flex('stick', 'open', smooth(reach))
        }
      }
      intoGrip.copy(holder.quaternion).invert()
      const width = shown === 'crate' ? 0.44 : shown === 'freight' ? freightWidth : 0.29
      if (armed) {
        // Bring elbows down outside the image, well forward of the eye.
        const long = shown === 'shotgun'
        right.dress(a.set(0.39, -0.49, -0.28).sub(holder.position).applyQuaternion(intoGrip))
        left.dress(a.set(long ? -0.36 : -0.31, -0.53, long ? -0.54 : -0.3)
          .sub(holder.position).applyQuaternion(intoGrip))
      } else for (const [hand, side] of [[right, 1], [left, -1]] as const) {
        // The right arm lies along the shaft, behind the handle.
        if (shown === 'shovel') a.set(side > 0 ? 0.85 : -0.4, side > 0 ? -0.36 : -0.52, side > 0 ? 0.2 : 0.1)
        else a.set(width * side, over && shown === 'freight' ? -0.2 : -0.315, 0.018)
        a.sub(holder.position).applyQuaternion(intoGrip)
        // A forearm is only so long, and no sleeve is stretched to reach.
        if (shown === 'shovel' || shown === 'freight') a.sub(hand.root.position).setLength(0.41).add(hand.root.position)
        hand.dress(a)
      }
      if (shown) {
        for (const kind in standIns) standIns[kind as Kind].visible = kind === shown
        motion.updateMatrix()
        holder.updateMatrix()
        shade.matrix.multiplyMatrices(motion.matrix, holder.matrix)
        // From the world into the rig's own frame.
        if (s.sun) shade.matrix.premultiply(slid.setPosition(a.copy(s.sun).multiplyScalar(-0.2).applyQuaternion(turned.copy(rig.quaternion).invert())))
        shade.matrixWorldNeedsUpdate = true
      }
      shade.visible = shown !== null
      // Draw the flash on the frame of the shot however long that frame is, then let it go.
      m.flash.opacity = flash > 0 ? 0.95 : 0
      for (const f of flashes) f.visible = flash > 0
      flash = Math.max(0, flash - dt)
    },
    dispose() {
      scene.remove(rig)
      cartridges.dispose()
      cartridgeBrass.dispose()
      shade.removeFromParent()
      rig.traverse((o) => (o as T.Mesh).geometry?.dispose())
    },
  }
}
export type ViewModel = ReturnType<typeof viewModel>
