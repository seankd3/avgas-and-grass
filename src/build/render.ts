// Placed builds drawn from their real parts: every part's own shape at its own pose, in the
// settlement PBR atlas (src/places/materials.ts) with its stock's colour, merged into one mesh per
// build. Only what moves or glows is kept apart: wind rotors and winch drums turn at the rpm the
// machine reports, lamps light by their lumens, a stove's firebox by its fire, and a windsock swings
// downwind. Also the translucent ghost of what is about to be placed, and staked strips' cones.

import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { compileAssembly, type CompiledAssembly, type FlatPart, windsockMastBlueprint } from '../engineering'
import { finish, panelUV, siding } from '../places/materials'
import type { Machines } from './machines'
import { compiledOf, type CustomStrip, type FieldState, halfExtents, type PlacedBuild, solid } from './state'
import { stripMarks } from './strips'

type Look = { color: number; finish: number }

/** What a part is made of, as the eye sees it. */
function look(p: FlatPart): Look {
  const s = p.spec
  if (s.type === 'runway-cone') return { color: 0xd8571c, finish: finish.rubber }
  if (s.type === 'windsock') return { color: 0xe0661f, finish: finish.cloth }
  if (s.type === 'solar-panel') return { color: 0x26324a, finish: finish.glass }
  if (s.type === 'corrugated-sheet') return { color: 0xa9aaa6, finish: finish.roof }
  if (s.type === 'battery') return { color: 0x2f3a33, finish: finish.plain }
  if (s.type === 'tire') return { color: 0x1f1f1f, finish: finish.rubber }
  if (s.type === 'wind-rotor') return { color: 0xcdb38a, finish: finish.boards }
  if (s.type === 'cargo-sled') return { color: 0xb59a6e, finish: finish.ply }
  switch (s.material) {
    case 'sitka-spruce':
      return { color: 0xb38d5d, finish: finish.boards }
    case 'birch-ply':
    case 'mineral-wool':
      return { color: 0xd3bd93, finish: finish.ply }
    case 'cast-iron':
      return { color: 0x2d2a27, finish: finish.rust }
    case 'al-6061-t6':
    case 'al-2024-t3':
    case 'al-7075-t6':
      return { color: 0xc4c7c9, finish: finish.tin }
    case 'natural-rubber':
      return { color: 0x262626, finish: finish.rubber }
    case 'cotton-canvas':
      return { color: 0xc9b98f, finish: finish.tarp }
    case 'copper':
      return { color: 0x55585a, finish: finish.plain }
    case 'lead':
      return { color: 0x30382f, finish: finish.plain }
    default:
      return { color: 0x7f8486, finish: finish.tin }
  }
}

/** Is this part drawn apart from the rest, because it moves or glows? */
const turns = (p: FlatPart) => p.spec.mechanical?.kind === 'rotor' && !!(p.spec.mechanical.turbine || p.spec.mechanical.drum)
const lamp = (p: FlatPart) => p.spec.electrical?.kind === 'load' && p.spec.electrical.role === 'lamp'
const stove = (p: FlatPart) => !!p.spec.combustion
const sock = (p: FlatPart) => p.spec.type === 'windsock'

/** A part's shape in its own frame (cylinders and spin axes along local X). */
function shapeGeometry(p: FlatPart): T.BufferGeometry {
  const s = p.spec
  const tb = s.mechanical?.kind === 'rotor' ? s.mechanical.turbine : undefined
  if (tb) {
    // Spruce blades radiating in the rotor plane (local Y–Z), with a steel hub.
    const parts: T.BufferGeometry[] = []
    const L = tb.radiusM * 0.88, chord = 0.08 * tb.radiusM
    for (let k = 0; k < tb.blades; k++) {
      const g = new T.BoxGeometry(0.02 * tb.radiusM + 0.01, L, chord)
      g.translate(0, tb.radiusM * 0.12 + L / 2, 0)
      g.rotateX((k * 2 * Math.PI) / tb.blades)
      parts.push(g)
    }
    const hub = new T.CylinderGeometry(0.12 * tb.radiusM, 0.12 * tb.radiusM, 0.06, 16).rotateZ(-Math.PI / 2)
    parts.push(hub)
    const merged = mergeGeometries(parts.map((g) => g.toNonIndexed()))!
    for (const g of parts) g.dispose()
    return merged
  }
  if (s.type === 'windsock') {
    const h = halfExtents(s.shape)
    // Throat at −X on the spindle, tapering downwind along +X.
    return new T.CylinderGeometry(h[1] * 0.55, h[1], 2 * h[0], 18, 1, true).rotateZ(Math.PI / 2)
  }
  if (s.type === 'runway-cone') {
    const h = halfExtents(s.shape)
    return new T.ConeGeometry(h[0], 2 * h[1], 16)
  }
  if (s.shape.kind === 'cylinder') {
    const r = Math.max(s.shape.radius, 0.004)
    return new T.CylinderGeometry(r, r, Math.max(s.shape.length, 0.004), r > 0.2 ? 28 : 14).rotateZ(-Math.PI / 2)
  }
  const [x, y, z] = s.shape.size
  return new T.BoxGeometry(Math.max(x, 0.004), Math.max(y, 0.004), Math.max(z, 0.004))
}

/** A part's geometry posed in its assembly, with its atlas panel and stock colour baked in. */
function partGeometry(p: FlatPart, origin?: FlatPart['pose']): T.BufferGeometry {
  const g0 = shapeGeometry(p)
  const g = g0.index ? g0.toNonIndexed() : g0
  if (g !== g0) g0.dispose()
  const lk = look(p)
  panelUV(lk.finish, g.getAttribute('uv') as T.BufferAttribute)
  const c = new T.Color(lk.color)
  const n = g.getAttribute('position').count
  const col = new Float32Array(n * 3)
  const nrm = g.getAttribute('normal') as T.BufferAttribute
  for (let i = 0; i < n; i++) {
    // A little ambient occlusion on downward faces keeps the stock from looking flat.
    const shade = 0.82 + 0.18 * (0.5 + 0.5 * nrm.getY(i))
    col[3 * i] = c.r * shade
    col[3 * i + 1] = c.g * shade
    col[3 * i + 2] = c.b * shade
  }
  g.setAttribute('color', new T.BufferAttribute(col, 3))
  const m = new T.Matrix4().compose(
    new T.Vector3(...p.pose.position),
    new T.Quaternion(...p.pose.quaternion),
    new T.Vector3(1, 1, 1),
  )
  if (origin) m.premultiply(new T.Matrix4().compose(new T.Vector3(...origin.position), new T.Quaternion(...origin.quaternion), new T.Vector3(1, 1, 1)).invert())
  g.applyMatrix4(m)
  return g
}

function merged(parts: readonly FlatPart[]): T.BufferGeometry | null {
  if (!parts.length) return null
  const gs = parts.map((p) => partGeometry(p))
  const out = mergeGeometries(gs)
  for (const g of gs) g.dispose()
  out?.computeBoundingSphere()
  return out
}

type Dynamic = { mesh: T.Object3D; path: string; angle: number }
type View = { build: PlacedBuild; group: T.Group; spinners: Dynamic[]; lamps: { mesh: T.Mesh; path: string; mat: T.MeshStandardMaterial }[]; fires: { mesh: T.Mesh; path: string; mat: T.MeshStandardMaterial }[]; socks: Dynamic[] }

export function createFieldRenderer(scene: T.Scene) {
  const root = new T.Group()
  root.name = 'field-builds'
  scene.add(root)
  const stock = siding()
  const lens = new T.MeshStandardMaterial({ color: 0xf4ead2, emissive: 0xffd49a, emissiveIntensity: 0, roughness: 0.25, metalness: 0 })
  const ember = new T.MeshStandardMaterial({ color: 0x1b1310, emissive: 0xff5a14, emissiveIntensity: 0, roughness: 0.9 })
  const ghostOk = new T.MeshBasicMaterial({ color: 0xd9e3e6, transparent: true, opacity: 0.22, depthWrite: false })
  const ghostBad = new T.MeshBasicMaterial({ color: 0xc0705c, transparent: true, opacity: 0.2, depthWrite: false })
  const views = new Map<string, View>()
  const owned = new Set<T.BufferGeometry>()
  const own = <G extends T.BufferGeometry>(g: G) => (owned.add(g), g)
  const drop = (g: T.BufferGeometry) => (owned.delete(g), g.dispose())

  function view(b: PlacedBuild): View {
    const c = compiledOf(b)
    const group = new T.Group()
    group.name = 'build:' + b.id
    group.position.set(b.pose.x, b.pose.y, b.pose.z)
    group.rotation.y = b.pose.yaw
    const doors = doorsOf(c)
    const fixed = c.parts.filter((p) => solid(p) && !turns(p) && !sock(p) && !doors.has(p.path))
    const g = merged(fixed)
    if (g) {
      const m = new T.Mesh(own(g), stock)
      m.castShadow = m.receiveShadow = true
      group.add(m)
    }
    const v: View = { build: b, group, spinners: [], lamps: [], fires: [], socks: [] }
    for (const p of c.parts) {
      if (!doors.has(p.path)) continue
      // Hung on its edge at local −X and swung 75° outward about its height (local Z).
      const h = halfExtents(p.spec.shape)
      const pivot = new T.Group()
      pivot.position.set(...p.pose.position)
      pivot.quaternion.set(...p.pose.quaternion)
      const hinge = new T.Group()
      hinge.position.set(-h[0], 0, 0)
      hinge.rotation.z = 1.3
      const g = partGeometry(p, p.pose)
      g.translate(h[0], 0, 0)
      const m = new T.Mesh(own(g), stock)
      m.castShadow = m.receiveShadow = true
      hinge.add(m)
      pivot.add(hinge)
      group.add(pivot)
    }
    for (const p of c.parts) {
      if (turns(p) || sock(p)) {
        // Posed at its own origin, so it turns about its own axis.
        const pivot = new T.Group()
        pivot.position.set(...p.pose.position)
        pivot.quaternion.set(...p.pose.quaternion)
        const m = new T.Mesh(own(partGeometry(p, p.pose)), stock)
        m.castShadow = true
        pivot.add(m)
        group.add(pivot)
        ;(sock(p) ? v.socks : v.spinners).push({ mesh: pivot, path: p.path, angle: 0 })
      }
      if (lamp(p)) {
        // The lens on the lamp's +Z face.
        const h = halfExtents(p.spec.shape)
        const mat = lens.clone()
        const m = new T.Mesh(own(new T.PlaneGeometry(2 * h[0] * 0.8, 2 * h[1] * 0.75)), mat)
        m.position.set(0, 0, h[2] + 0.002)
        const pivot = new T.Group()
        pivot.position.set(...p.pose.position)
        pivot.quaternion.set(...p.pose.quaternion)
        pivot.add(m)
        group.add(pivot)
        v.lamps.push({ mesh: m, path: p.path, mat })
      }
      if (stove(p)) {
        // The firebox door's glass, on the stove's +Z face.
        const h = halfExtents(p.spec.shape)
        const mat = ember.clone()
        const m = new T.Mesh(own(new T.PlaneGeometry(2 * h[0] * 0.45, 2 * h[1] * 0.3)), mat)
        m.position.set(0, -h[1] * 0.15, h[2] + 0.003)
        const pivot = new T.Group()
        pivot.position.set(...p.pose.position)
        pivot.quaternion.set(...p.pose.quaternion)
        pivot.add(m)
        group.add(pivot)
        v.fires.push({ mesh: m, path: p.path, mat })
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
    v.group.removeFromParent()
    v.group.traverse((o) => {
      const m = o as T.Mesh
      if (m.geometry) drop(m.geometry)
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
  function ghostShape(key: string, c: CompiledAssembly) {
    let g = ghostGeometry.get(key)
    if (!g) {
      g = merged(c.parts.filter(solid)) ?? new T.BufferGeometry()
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
      for (const b of field.builds) if (!views.has(b.id)) views.set(b.id, view(b))
    },
    /** Turn, light and swing what the machines say is turning, lit and blowing. */
    update(dt: number, machines: Machines, wind: { x: number; z: number }, camera: T.Vector3) {
      for (const v of views.values()) {
        const near = camera.distanceToSquared(v.group.position) < 600 ** 2
        v.group.visible = camera.distanceToSquared(v.group.position) < 3000 ** 2
        if (!near) continue
        const rt = machines.runtime(v.build.id)
        if (!rt) continue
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
        }
        for (const f of v.fires) {
          const lit = rt.state.lit.get(f.path) && (rt.state.fuelKg.get(f.path) ?? 0) > 0
          const t = rt.state.temp.get(f.path) ?? 0
          const flicker = 0.85 + 0.15 * Math.sin(performance.now() * 0.013 + f.mesh.id) * Math.sin(performance.now() * 0.0071)
          f.mat.emissiveIntensity = lit ? (1.2 + Math.min(2.5, Math.max(0, t) / 120)) * flicker : Math.max(0, (t - 60) / 400)
        }
        for (const s of v.socks) swing(s, wind, v.build.pose.yaw, dt)
      }
      for (const s of stripSocks) swing(s, wind, 0, dt)
    },
    /** Show what is about to be placed, where it would go: pale if it fits, rust-red if not. */
    ghost(show: { key: string; compiled: CompiledAssembly; position: T.Vector3; quaternion: T.Quaternion; ok: boolean } | null) {
      ghost.visible = !!show
      if (!show) return
      ghost.geometry = ghostShape(show.key, show.compiled)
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
      const mastGeometry = own(merged(mast.parts.filter((p) => solid(p) && !sock(p)))!)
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
      strips?.traverse((o) => o instanceof T.InstancedMesh && o.dispose())
      for (const v of views.values()) release(v)
      views.clear()
      root.removeFromParent()
      ghost.removeFromParent()
      for (const g of owned) g.dispose()
      owned.clear()
      ghostGeometry.clear()
      for (const m of [stock, lens, ember, ghostOk, ghostBad]) m.dispose()
    },
  }
}

export type Solid = { readonly id: string; readonly half: [number, number, number]; readonly position: T.Vector3; readonly quaternion: T.Quaternion }

/**
 * A shelter's door: of the walls closing in an air space, the one on its front (−Z) side. It stands
 * open on its hinge so the pilot can step in out of the weather.
 */
export function doorsOf(c: CompiledAssembly): Set<string> {
  const best = new Map<string, { path: string; facing: number }>()
  for (const k of c.connections) {
    const zoneEnd = [k.a, k.b].find((e) => e.port === 'envelope' && c.byPath.get(e.part)?.spec.zone)
    if (!zoneEnd) continue
    const wall = c.byPath.get(zoneEnd === k.a ? k.b.part : k.a.part)
    const zone = c.byPath.get(zoneEnd.part)!
    if (!wall) continue
    const h = halfExtents(wall.spec.shape)
    const n: [number, number, number] = [0, 0, 0]
    n[h.indexOf(Math.min(...h))] = 1
    const w = new T.Vector3(...n).applyQuaternion(new T.Quaternion(...wall.pose.quaternion))
    if (Math.abs(w.y) > 0.5) continue // a roof or a floor
    const facing = (zone.pose.position[2] - wall.pose.position[2]) * Math.abs(w.z)
    const b = best.get(zone.path)
    if (!b || facing > b.facing) best.set(zone.path, { path: wall.path, facing })
  }
  return new Set([...best.values()].map((d) => d.path))
}

/**
 * The solid boxes of a build that a walking pilot cannot pass through; a shelter's door stands open.
 */
export function solidsOf(c: CompiledAssembly, b: PlacedBuild): Solid[] {
  const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), b.pose.yaw)
  const origin = new T.Vector3(b.pose.x, b.pose.y, b.pose.z)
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

export type FieldRenderer = ReturnType<typeof createFieldRenderer>
