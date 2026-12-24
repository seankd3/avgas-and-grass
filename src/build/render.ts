// Placed builds drawn from their real parts: every part's own shape at its own pose, in the
// settlement PBR atlas (src/places/materials.ts) with its stock's colour, merged into one mesh per
// build. Only what moves or glows is kept apart: wind rotors and winch drums turn at the rpm the
// machine reports, lamps light by their lumens, a stove's firebox by its fire, and a windsock swings
// downwind. A field machine is drawn as its 1997 shop model instead (shop.ts), one shared geometry per
// kind in the same atlas. Also the translucent ghost of what is about to be placed, and staked strips' cones.

import * as T from 'three'
import { drawingTool } from './homebuilt'
import { compileAssembly, type CompiledAssembly, type FlatPart, windsockMastBlueprint } from '../engineering'
import { finish, panelUV, siding } from '../places/materials'
import { worthDrawing } from '../render/detail'
import { type Glow, type Room, rooms } from '../render/rooms'
import { type Fire, fires, KINDS } from '../fx/flame'
import { dress, weathered } from '../render/wear'
import type { Machines } from './machines'
import { compiledOf, type CustomStrip, type FieldState, halfExtents, type PlacedBuild, solid } from './state'
import { stripMarks } from './strips'
import { doorsOf, openDoorPose } from './door'
import { machineType, type Tool } from './equipment'
import { fieldTool, type Marks, merged, partGeometry, savedMarks } from './partMesh'
import { machineExtent, machineGeometry, shopMachineId } from './shop'

/** Is this part drawn apart from the rest, because it moves or glows? */
const turns = (p: FlatPart) => p.spec.mechanical?.kind === 'rotor' && !!(p.spec.mechanical.turbine || p.spec.mechanical.drum || p.spec.type === 'tool-spindle')
const lamp = (p: FlatPart) => p.spec.electrical?.kind === 'load' && p.spec.electrical.role === 'lamp'
const stove = (p: FlatPart) => !!p.spec.combustion
const sock = (p: FlatPart) => p.spec.type === 'windsock'

/** A part no longer than this is a fitting, m. */
const FITTING_M = 0.25

/** Share of a stove's firelight that comes out through its door glass. */
const STOVE_GLASS = 0.3

type Shining = Extract<Glow, { lumens: number }>
/** A lens or door glass on a part's +Z face, `w` by `h` m and `lift` m up from its middle. */
function faceGlow(p: FlatPart, kind: Shining['kind'], w: number, h: number, lift: number): Shining {
  const q = new T.Quaternion(...p.pose.quaternion)
  const at = new T.Vector3(0, lift, halfExtents(p.spec.shape)[2]).applyQuaternion(q)
  return { kind, lumens: 0, half: new T.Vector2(w / 2, h / 2), facing: new T.Vector3(0, 0, 1).applyQuaternion(q), at: at.add(new T.Vector3(...p.pose.position)) }
}

/** The doorway a door leaves when it stands open: its panel's own rectangle, shining into the room. */
function doorway(p: FlatPart, room: T.Box3): Glow {
  const h = halfExtents(p.spec.shape), thin = h.indexOf(Math.min(...h))
  const q = new T.Quaternion(...p.pose.quaternion), at = new T.Vector3(...p.pose.position)
  const facing = new T.Vector3().setComponent(thin, 1).applyQuaternion(q)
  if (facing.dot(room.getCenter(new T.Vector3()).sub(at)) < 0) facing.negate()
  const half = new T.Vector2()
  for (let i = 0; i < 3; i++) {
    if (i === thin) continue
    const along = new T.Vector3().setComponent(i, h[i]).applyQuaternion(q)
    half.x += Math.hypot(along.x, along.z)
    half.y += Math.abs(along.y)
  }
  return { kind: 'opening', at, facing, half }
}

/** Each closed air space of a build with what lights it: its open door, then its lamps and stoves. */
export function roomsOf(c: CompiledAssembly, boxes: ReturnType<Machines['rooms']>, sources: readonly Glow[]): Room[] {
  const doors = doorsOf(c)
  return boxes.map(({ min, max }) => {
    const box = new T.Box3(new T.Vector3(...min), new T.Vector3(...max))
    const reach = box.clone().expandByScalar(0.1)
    const open = c.parts.filter((p) => doors.has(p.path)).map((p) => doorway(p, box))
    return { min: box.min, max: box.max, glows: [...open, ...sources].filter((g) => reach.containsPoint(g.at)) }
  })
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...b].every((x) => a.has(x))
const sameMarks = (a: Marks, b: Marks) =>
  a.structural.size === b.structural.size && [...b.structural].every(([where, status]) => a.structural.get(where) === status) &&
  sameSet(a.scorched, b.scorched) && sameSet(a.fired, b.fired)

type Dynamic = { mesh: T.Object3D; path: string; angle: number }
type Lit = { mesh: T.Mesh; path: string; mat: T.MeshStandardMaterial; glow: Shining }
type View = { fittings?: T.Mesh; build: PlacedBuild; group: T.Group; spinners: Dynamic[]; lamps: Lit[]; fires: (Lit & { fire: Fire; heat: number })[]; socks: Dynamic[]; rooms?: Room[]; marks: Marks; checked: number }

export function createFieldRenderer(scene: T.Scene) {
  const root = new T.Group()
  root.name = 'field-builds'
  scene.add(root)
  const stock = siding()
  weathered(stock)
  rooms.light(stock)
  const lens = new T.MeshStandardMaterial({ color: 0xf4ead2, emissive: 0xffd49a, emissiveIntensity: 0, roughness: 0.25, metalness: 0 })
  const ember = new T.MeshStandardMaterial({ color: 0x1b1310, emissive: 0xff5a14, emissiveIntensity: 0, roughness: 0.9 })
  const ghostOk = new T.MeshBasicMaterial({ color: 0xd9e3e6, transparent: true, opacity: 0.22, depthWrite: false })
  const ghostBad = new T.MeshBasicMaterial({ color: 0xc0705c, transparent: true, opacity: 0.2, depthWrite: false })
  const views = new Map<string, View>()
  const owned = new Set<T.BufferGeometry>()
  const own = <G extends T.BufferGeometry>(g: G) => (owned.add(g), g)
  const drop = (g: T.BufferGeometry) => (owned.delete(g), g.dispose())
  // One geometry per kind of machine, shared by every placed one and the ghost, freed with the renderer.
  const machines = new Map<Tool, T.BufferGeometry>()
  const shared = new Set<T.BufferGeometry>()
  function machine(t: Tool) {
    let g = machines.get(t)
    if (!g) machines.set(t, (g = own(dress(machineGeometry(t), fieldTool)))), shared.add(g), g.computeBoundingBox(), g.computeBoundingSphere()
    return g
  }

  function view(b: PlacedBuild, marks: Marks): View {
    const c = compiledOf(b)
    const group = new T.Group()
    group.name = 'build:' + b.id
    group.position.set(b.pose.x, b.pose.y, b.pose.z)
    group.rotation.y = b.pose.yaw
    const doors = doorsOf(c)
    const tool = machineType(b.blueprint)
    const still = c.parts.filter((p) => solid(p) && !turns(p) && !sock(p) && !doors.has(p.path))
    const small = (p: FlatPart) => Math.max(...halfExtents(p.spec.shape)) < FITTING_M / 2
    const g = tool ? machine(tool) : merged(still.filter((p) => !small(p)), c, !!b.drive, marks)
    // Switches, fuses and bolts go in a mesh of their own, dropped once they are under a pixel.
    const fine = tool ? null : merged(still.filter(small), c, false, marks, true)
    const add = (g: T.BufferGeometry | null, shared = false) => {
      if (!g) return
      const m = new T.Mesh(shared ? g : own(g), stock)
      m.castShadow = m.receiveShadow = true
      group.add(m)
      return m
    }
    add(g, !!tool)
    const fittings = add(fine)
    const v: View = { fittings, build: b, group, spinners: [], lamps: [], fires: [], socks: [], marks, checked: 0 }
    for (const p of c.parts) {
      if (!doors.has(p.path)) continue
      // Standing open on its hinge, exactly where the view ray meets it (door.ts).
      const open = openDoorPose(p)
      const m = new T.Mesh(own(partGeometry(p, p.pose, marks)), stock)
      m.position.set(...open.position)
      m.quaternion.set(...open.quaternion)
      m.castShadow = m.receiveShadow = true
      group.add(m)
    }
    for (const p of c.parts) {
      if (turns(p) || sock(p)) {
        // Posed at its own origin, so it turns about its own axis.
        const pivot = new T.Group()
        pivot.position.set(...p.pose.position)
        pivot.quaternion.set(...p.pose.quaternion)
        const m = new T.Mesh(own(partGeometry(p, p.pose, marks)), stock)
        m.castShadow = true
        pivot.add(m)
        group.add(pivot)
        ;(sock(p) ? v.socks : v.spinners).push({ mesh: pivot, path: p.path, angle: 0 })
      }
      if (lamp(p)) {
        // The lens on the lamp's +Z face.
        const h = halfExtents(p.spec.shape)
        const mat = lens.clone()
        const w = 2 * h[0] * 0.8, tall = 2 * h[1] * 0.75
        const m = new T.Mesh(own(new T.PlaneGeometry(w, tall)), mat)
        m.position.set(0, 0, h[2] + 0.002)
        const pivot = new T.Group()
        pivot.position.set(...p.pose.position)
        pivot.quaternion.set(...p.pose.quaternion)
        pivot.add(m)
        group.add(pivot)
        v.lamps.push({ mesh: m, path: p.path, mat, glow: faceGlow(p, 'lamp', w, tall, 0) })
      }
      if (stove(p)) {
        // The firebox door's glass, on the stove's +Z face.
        const h = halfExtents(p.spec.shape)
        const mat = ember.clone()
        const w = 2 * h[0] * 0.45, tall = 2 * h[1] * 0.3, lift = -h[1] * 0.15
        const m = new T.Mesh(own(new T.PlaneGeometry(w, tall)), mat)
        m.position.set(0, lift, h[2] + 0.003)
        const pivot = new T.Group()
        pivot.position.set(...p.pose.position)
        pivot.quaternion.set(...p.pose.quaternion)
        pivot.add(m)
        group.add(pivot)
        const burn = p.spec.combustion!, glow = faceGlow(p, 'fire', w, tall, lift)
        // The flames stand behind the glass, a hair in front of the ember bed it shows.
        const sill = glow.at.clone().addScaledVector(glow.facing, 0.006).setY(glow.at.y - tall / 2).applyAxisAngle(T.Object3D.DEFAULT_UP, b.pose.yaw).add(group.position)
        const fire = fires.add('stove', sill, {
          state: { fuel: 1, heat: 0, wetness: 0, wind: { x: 0, z: 0 }, age: 0 },
          door: { facing: glow.facing.clone().applyAxisAngle(T.Object3D.DEFAULT_UP, b.pose.yaw), width: w, height: tall },
        })
        v.fires.push({ mesh: m, path: p.path, mat, glow, fire, heat: ((burn.burnRateKgPerHr / 3600) * burn.heatValueJPerKg) / (1000 * KINDS.stove.kW) })
      }
    }
    root.add(group)
    return v
  }

  // A sock streams downwind about its vertical spindle, and droops in a calm.
  function swing(s: Dynamic, wind: { x: number; z: number }, yaw: number, dt: number) {
    const speed = Math.hypot(wind.x, wind.z)
    if (speed > 0.2) {
      const target = Math.atan2(-wind.z, wind.x) - yaw
      const d = ((((target - s.angle + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI
      s.angle += d * Math.min(1, dt * 2)
    }
    s.mesh.rotation.set(0, s.angle, -(Math.PI / 2) * 0.85 * (1 - Math.min(1, speed / 7)))
  }

  function release(v: View) {
    for (const f of v.fires) f.fire.remove()
    v.group.removeFromParent()
    v.group.traverse((o) => {
      const m = o as T.Mesh
      if (m.geometry && !shared.has(m.geometry)) drop(m.geometry)
      if (m.material && m.material !== stock) (m.material as T.Material).dispose()
    })
  }

  // ── the ghost ──
  const ghostGeometry = new Map<string, T.BufferGeometry>()
  const ghost = new T.Mesh(own(new T.BufferGeometry()), ghostOk)
  ghost.visible = false
  ghost.renderOrder = 3
  ghost.raycast = () => {}
  scene.add(ghost)
  function ghostShape(key: string, c: CompiledAssembly, blueprint?: string) {
    const tool = blueprint && machineType(blueprint)
    if (tool) return machine(tool)
    let g = ghostGeometry.get(key)
    if (!g) {
      g = merged(c.parts.filter(solid), c, !!drawingTool(c)) ?? new T.BufferGeometry()
      ghostGeometry.set(key, own(g))
    }
    return g
  }

  // ── staked strips: cones and a windsock mast ──
  let strips: T.Group | undefined
  let stripSocks: Dynamic[] = []
  let stripKey = ''
  const mast = compileAssembly(windsockMastBlueprint())

  return {
    root,
    /** Bring the drawn builds in line with the field. */
    sync(field: FieldState) {
      const ids = new Set(field.builds.map((b) => b.id))
      for (const [id, v] of views) if (!ids.has(id) || field.builds.find((b) => b.id === id)!.document !== v.build.document) (release(v), views.delete(id))
      for (const b of field.builds) if (!views.has(b.id)) views.set(b.id, view(b, savedMarks(b)))
    },
    /** Turn, light and swing what the machines say is turning, lit and blowing. */
    update(dt: number, machines: Machines, wind: { x: number; z: number }, camera: T.Vector3) {
      rooms.begin()
      for (let v of views.values()) {
        const near = camera.distanceToSquared(v.group.position) < 600 ** 2
        v.group.visible = camera.distanceToSquared(v.group.position) < 3000 ** 2
        if (v.fittings) v.fittings.visible = worthDrawing(v.fittings.visible, FITTING_M, camera.distanceTo(v.group.position))
        if (!near) continue
        const rt = machines.runtime(v.build.id)
        if (!rt) continue
        if ((v.checked -= dt) <= 0) {
          v.checked = 0.5
          const now = machines.marks(v.build.id)!
          if (!sameMarks(v.marks, now)) {
            const old = v
            release(old)
            views.set(old.build.id, (v = view(old.build, now)))
            v.spinners.forEach((s, i) => (s.angle = old.spinners[i].angle))
          }
        }
        for (const s of v.spinners) {
          const g = rt.model.groupOf.get(s.path)
          const omega = g === undefined ? 0 : rt.state.omega[g] * (rt.model.groups[g].members.find((m) => m.part === s.path)?.sign ?? 1)
          s.angle = (s.angle + omega * dt) % (2 * Math.PI)
          s.mesh.children[0].rotation.x = s.angle
        }
        for (const l of v.lamps) {
          const i = rt.model.elementOf.get(l.path)
          const lm = i === undefined ? 0 : rt.state.lumens[i]
          l.mat.emissiveIntensity = Math.min(6, lm / 250)
          l.glow.lumens = lm
        }
        for (const f of v.fires) {
          const lit = rt.state.lit.get(f.path) && (rt.state.fuelKg.get(f.path) ?? 0) > 0
          const t = rt.state.temp.get(f.path) ?? 0
          f.fire.state.heat = lit ? Math.min(1, f.heat) : 0
          f.fire.state.fuel = Math.min(1, (rt.state.fuelKg.get(f.path) ?? 0) / 2)
          f.mat.emissiveIntensity = (lit ? 0.5 : 0) + T.MathUtils.clamp((t - 60) / 400, 0, 1.2)
          f.glow.lumens = f.fire.lumens * STOVE_GLASS
        }
        v.rooms ??= roomsOf(compiledOf(v.build), machines.rooms(v.build.id), [...v.lamps, ...v.fires].map((l) => l.glow))
        for (const r of v.rooms) rooms.offer(r, v.build.pose, camera.distanceTo(v.group.position))
        for (const s of v.socks) swing(s, wind, v.build.pose.yaw, dt)
      }
      rooms.commit()
      for (const s of stripSocks) swing(s, wind, 0, dt)
    },
    /** Show what is about to be placed, where it would go: pale if it fits, rust-red if not. */
    ghost(show: { key: string; compiled: CompiledAssembly; blueprint?: string; position: T.Vector3; quaternion: T.Quaternion; ok: boolean } | null) {
      ghost.visible = !!show
      if (!show) return
      ghost.geometry = ghostShape(show.key, show.compiled, show.blueprint)
      ghost.material = show.ok ? ghostOk : ghostBad
      ghost.position.copy(show.position)
      ghost.quaternion.copy(show.quaternion)
    },
    /** Draw cones down both edges of every staked strip and a windsock mast off its threshold. */
    strips(list: readonly CustomStrip[], altitude: (x: number, z: number) => number) {
      const key = list.map((s) => `${s.id}:${s.x},${s.z},${s.heading},${s.lengthM},${s.widthM}`).join('|')
      if (key === stripKey) return
      stripKey = key
      if (strips) {
        strips.removeFromParent()
        const gs = new Set<T.BufferGeometry>()
        strips.traverse((o) => {
          if (o instanceof T.InstancedMesh) o.dispose()
          if ((o as T.Mesh).geometry) gs.add((o as T.Mesh).geometry)
        })
        for (const g of gs) drop(g)
        strips = undefined
        stripSocks = []
      }
      if (!list.length) return
      strips = new T.Group()
      strips.name = 'field-strips'
      const coneSpec = { color: 0xd8571c, finish: finish.rubber }
      const g0 = new T.ConeGeometry(0.18, 0.71, 14).toNonIndexed()
      panelUV(coneSpec.finish, g0.getAttribute('uv') as T.BufferAttribute)
      const n = g0.getAttribute('position').count
      const col = new Float32Array(n * 3)
      const c = new T.Color(coneSpec.color)
      for (let i = 0; i < n; i++) {
        // A white reflective band round the middle.
        const y = g0.getAttribute('position').getY(i)
        const band = Math.abs(y - 0.02) < 0.09 ? 1 : 0
        col.set(band ? [0.92, 0.92, 0.9] : [c.r, c.g, c.b], 3 * i)
      }
      g0.setAttribute('color', new T.BufferAttribute(col, 3))
      const marks = list.map((s) => stripMarks(s))
      const count = marks.reduce((k, m) => k + m.cones.length, 0)
      const cones = new T.InstancedMesh(own(g0), stock, count)
      cones.castShadow = true
      const mtx = new T.Matrix4()
      let k = 0
      for (const m of marks) for (const p of m.cones) cones.setMatrixAt(k++, mtx.makeTranslation(p.x, altitude(p.x, p.z) + 0.355, p.z))
      cones.computeBoundingSphere()
      strips.add(cones)
      const mastGeometry = own(merged(mast.parts.filter((p) => solid(p) && !sock(p)), mast)!)
      const sockPart = mast.parts.find(sock)!
      const sockGeometry = own(partGeometry(sockPart, sockPart.pose))
      stripSocks = []
      for (const m of marks) {
        const at = m.windsock
        const pole = new T.Mesh(mastGeometry, stock)
        pole.castShadow = true
        pole.position.set(at.x, altitude(at.x, at.z), at.z)
        const pivot = new T.Group()
        pivot.position.set(...sockPart.pose.position)
        const sk = new T.Mesh(sockGeometry, stock)
        sk.castShadow = true
        pivot.add(sk)
        pole.add(pivot)
        strips.add(pole)
        stripSocks.push({ mesh: pivot, path: sockPart.path, angle: 0 })
      }
      root.add(strips)
    },
    /** Tight boxes around a build's solid parts, for the walking body to bump into. */
    solids(b: PlacedBuild) {
      return solidsOf(compiledOf(b), b)
    },
    dispose() {
      rooms.begin()
      rooms.commit()
      strips?.traverse((o) => o instanceof T.InstancedMesh && o.dispose())
      for (const v of views.values()) release(v)
      views.clear()
      root.removeFromParent()
      ghost.removeFromParent()
      for (const g of owned) g.dispose()
      owned.clear()
      ghostGeometry.clear()
      machines.clear()
      shared.clear()
      for (const m of [stock, lens, ember, ghostOk, ghostBad]) m.dispose()
    },
  }
}

export type Solid = { readonly id: string; readonly half: [number, number, number]; readonly position: T.Vector3; readonly quaternion: T.Quaternion }

/**
 * The solid boxes of a build that a walking pilot cannot pass through; a shelter's door stands open.
 */
export function solidsOf(c: CompiledAssembly, b: PlacedBuild): Solid[] {
  const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), b.pose.yaw)
  const origin = new T.Vector3(b.pose.x, b.pose.y, b.pose.z)
  const tool = machineType(b.blueprint)
  if (tool) {
    // The shop model's whole envelope, as the hangar's own copy is solid (src/places/machines.ts).
    const { max } = machineExtent(tool)
    const half: [number, number, number] = [max[0], max[1] / 2, max[2]]
    return [{ id: b.id + ':' + shopMachineId(tool), half, position: new T.Vector3(0, half[1], 0).applyQuaternion(turn).add(origin), quaternion: turn }]
  }
  const doors = doorsOf(c)
  const out: Solid[] = []
  for (const p of c.parts) {
    if (!solid(p) || doors.has(p.path) || p.spec.type === 'wind-rotor' || p.spec.type === 'windsock') continue
    const h = halfExtents(p.spec.shape)
    if (Math.max(...h) < 0.05) continue
    out.push({
      id: b.id + ':' + p.path,
      half: [Math.max(h[0], 0.01), Math.max(h[1], 0.01), Math.max(h[2], 0.01)],
      position: new T.Vector3(...p.pose.position).applyQuaternion(turn).add(origin),
      quaternion: turn.clone().multiply(new T.Quaternion(...p.pose.quaternion)),
    })
  }
  return out
}
