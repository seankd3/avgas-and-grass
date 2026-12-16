// Seeing and touching what has been built: a view ray against the real part shapes of every placed
// assembly, and snap-on parts that mount magnetically to the surface under the dot through the
// engineering snap solver (src/engineering/snap.ts), then wire themselves to the battery that is
// there. Headless and pure.

import {
  addNode, type Assembly, battery, type CompiledAssembly, type ComponentNode, compileAssembly, composePose, connect, electricHeater, findNode,
  halogenLamp, hexBolt, identityPose, invertPose, normalize, partNode, type PartSpec, type Pose, portFrame, type Quat,
  quatFromTo, quatMul, rotate, roundTube, setPose, snapNode, solarPanel, toggleSwitch, transformPoint, type Vec3,
} from '../engineering'
import {
  assemblyOf, compiledOf, type FieldState, halfExtents, type PlacedBuild, rebuild, solid, toLocal, toWorld, yawQuat,
} from './state'
import { doorsOf, standingPose } from './door'
import { machineType, type Tool } from './equipment'
import { machineExtent } from './shop'

// ───────────────────────────── ray against parts ─────────────────────────────

export type PartHit = {
  readonly build: PlacedBuild
  /** Path of the atomic part, as the machine runtime and probe name it. */
  readonly path: string
  readonly distance: number
  /** World point and outward surface normal where the ray meets the part. */
  readonly point: Vec3
  readonly normal: Vec3
}

const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

/** Ray against a box (slab test) in its own frame. Returns distance and the face's axis. */
function rayBox(o: Vec3, d: Vec3, h: Vec3, maxT: number): { t: number; axis: number; sign: number } | undefined {
  let near = -Infinity, far = Infinity, axis = 0, sign = 1
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (Math.abs(o[i]) > h[i]) return
      continue
    }
    const t1 = (-h[i] - o[i]) / d[i], t2 = (h[i] - o[i]) / d[i]
    const lo = Math.min(t1, t2), hi = Math.max(t1, t2)
    if (lo > near) (near = lo), (axis = i), (sign = d[i] > 0 ? -1 : 1)
    far = Math.min(far, hi)
    if (near > far) return
  }
  if (far < 0 || near > maxT) return
  return { t: Math.max(0, near), axis, sign }
}

/** The nearest solid part of one build on a world ray. */
export function raycastBuild(b: PlacedBuild, origin: Vec3, dir: Vec3, maxDist: number): PartHit | undefined {
  const c = compiledOf(b)
  const o = toLocal(b.pose, origin)
  const d = rotate(yawQuat(-b.pose.yaw), dir)
  const tool = machineType(b.blueprint)
  if (tool) return raycastMachine(b, tool, c, o, d, maxDist)
  let best: PartHit | undefined
  for (const p of c.parts) {
    if (!solid(p)) continue
    // An open door is met where it hangs on its hinge, not across the doorway.
    const at = standingPose(c, p)
    const inv = conj(at.quaternion)
    const po = rotate(inv, [o[0] - at.position[0], o[1] - at.position[1], o[2] - at.position[2]])
    const pd = rotate(inv, d)
    const h = halfExtents(p.spec.shape)
    const r = rayBox(po, pd, [Math.max(h[0], 0.01), Math.max(h[1], 0.01), Math.max(h[2], 0.01)], best?.distance ?? maxDist)
    if (!r) continue
    const n: Vec3 = [0, 0, 0]
    n[r.axis] = r.sign
    const local: Vec3 = [o[0] + d[0] * r.t, o[1] + d[1] * r.t, o[2] + d[2] * r.t]
    best = { build: b, path: p.path, distance: r.t, point: toWorld(b.pose, local), normal: rotate(yawQuat(b.pose.yaw), rotate(at.quaternion, n)) }
  }
  return best
}

/**
 * A field machine is met on its shop model's envelope. The fixture part nearest that point stands
 * for it, since the multimeter and repairs work part by part.
 */
function raycastMachine(b: PlacedBuild, tool: Tool, c: CompiledAssembly, o: Vec3, d: Vec3, maxDist: number): PartHit | undefined {
  const { max } = machineExtent(tool)
  const r = rayBox([o[0], o[1] - max[1] / 2, o[2]], d, [max[0], max[1] / 2, max[2]], maxDist)
  if (!r) return
  const local: Vec3 = [o[0] + d[0] * r.t, o[1] + d[1] * r.t, o[2] + d[2] * r.t]
  let path: string | undefined, near = Infinity
  for (const p of c.parts) {
    if (!solid(p)) continue
    const [x, y, z] = p.pose.position
    const gap = Math.hypot(x - local[0], y - local[1], z - local[2])
    if (gap < near) (near = gap), (path = p.path)
  }
  if (!path) return
  const n: Vec3 = [0, 0, 0]
  n[r.axis] = r.sign
  return { build: b, path, distance: r.t, point: toWorld(b.pose, local), normal: rotate(yawQuat(b.pose.yaw), n) }
}

/** A circle on the ground, in the build's frame, that holds everything a ray can meet. */
function diskOf(b: PlacedBuild): { cx: number; cz: number; radius: number } {
  const tool = machineType(b.blueprint)
  if (!tool) return standingDisk(compiledOf(b))
  const { max } = machineExtent(tool)
  return { cx: 0, cz: 0, radius: Math.hypot(max[0], max[2]) }
}

const standingDiskCache = new WeakMap<CompiledAssembly, { cx: number; cz: number; radius: number }>()
function standingDisk(c: CompiledAssembly): { cx: number; cz: number; radius: number } {
  const cached = standingDiskCache.get(c)
  if (cached) return cached
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  for (const p of c.parts) {
    if (!solid(p)) continue
    const at = standingPose(c, p)
    const h = halfExtents(p.spec.shape)
    const r = Math.hypot(Math.max(h[0], 0.01), Math.max(h[1], 0.01), Math.max(h[2], 0.01))
    if (at.position[0] - r < minX) minX = at.position[0] - r
    if (at.position[0] + r > maxX) maxX = at.position[0] + r
    if (at.position[2] - r < minZ) minZ = at.position[2] - r
    if (at.position[2] + r > maxZ) maxZ = at.position[2] + r
  }
  const disk = minX === Infinity
    ? { cx: 0, cz: 0, radius: 0 }
    : { cx: (minX + maxX) * 0.5, cz: (minZ + maxZ) * 0.5, radius: Math.hypot((maxX - minX) * 0.5, (maxZ - minZ) * 0.5) }
  standingDiskCache.set(c, disk)
  return disk
}

/** The nearest part of any build on a world ray. */
export function raycastField(field: FieldState, origin: Vec3, dir: Vec3, maxDist: number): PartHit | undefined {
  let best: PartHit | undefined
  for (const b of field.builds) {
    // Cheap reject using standing-pose bounds (including swung-open doors) so offset parts and open doors remain reachable.
    const d = diskOf(b)
    const center = toWorld(b.pose, [d.cx, 0, d.cz])
    const dx = center[0] - origin[0], dz = center[2] - origin[2]
    if (Math.hypot(dx, dz) > maxDist + d.radius + 2) continue
    const h = raycastBuild(b, origin, dir, best?.distance ?? maxDist)
    if (h && (!best || h.distance < best.distance)) best = h
  }
  return best
}

// ───────────────────────────── snap-on parts ─────────────────────────────

export type PartKit = {
  readonly id: string
  readonly name: string
  /** The port that meets the surface. */
  readonly mount: string
  /** How it is wired to the battery it lands next to. */
  readonly role: 'load' | 'source' | 'store' | 'structure'
  readonly make: (busV: number) => PartSpec
}

export const PART_KITS: readonly PartKit[] = [
  { id: 'lamp', name: 'Halogen work lamp', mount: 'mount', role: 'load', make: (v) => halogenLamp({ watts: 55, nominalV: v }) },
  { id: 'solar', name: '100 W solar panel', mount: 'mount', role: 'source', make: (v) => solarPanel({ watts: 100, nominalV: v }) },
  { id: 'battery', name: '12 V 70 Ah battery', mount: 'base', role: 'store', make: () => battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }) },
  // About 400 W at its bus voltage, like a small cabin convector.
  { id: 'heater', name: 'Electric heater', mount: 'mount', role: 'load', make: (v) => electricHeater({ ohms: Math.round(((v * v) / 400) * 100) / 100, nominalV: v }) },
  { id: 'tube', name: '4130 structural tube', mount: 'end-a', role: 'structure', make: () => roundTube({ odMm: 38.1, wallMm: 1.65, lengthM: 1.2, material: 'steel-4130' }) },
]
export const partKit = (id: string) => PART_KITS.find((k) => k.id === id)

/** A kit part standing alone on the ground, as its own small assembly. */
export function standalone(kit: PartKit): Assembly {
  const spec = kit.make(12)
  const h = halfExtents(spec.shape)
  return addNode({ name: kit.name, nodes: [], connections: [], ports: [] }, partNode(kit.id, spec, { position: [0, h[1], 0], quaternion: [0, 0, 0, 1] }))
}

type Level = { readonly path: readonly string[]; readonly asm: Assembly; readonly frame: Pose }

/** The (sub-)assembly that directly holds a part, and that assembly's pose in the top frame. */
function levelOf(asm: Assembly, partPath: string): { level: Level; node: string } | undefined {
  const parts = partPath.split('/')
  let cur = asm, frame = identityPose()
  for (let i = 0; i < parts.length - 1; i++) {
    const n = cur.nodes.find((x) => x.id === parts[i])
    if (!n || n.kind !== 'assembly') return
    frame = composePose(frame, n.pose)
    cur = n.assembly
  }
  return { level: { path: parts.slice(0, -1), asm: cur, frame }, node: parts[parts.length - 1] }
}

/** Put an edited inner assembly back where it came from. */
function replaceLevel(asm: Assembly, path: readonly string[], inner: Assembly): Assembly {
  if (!path.length) return inner
  const [head, ...rest] = path
  return {
    ...asm,
    nodes: asm.nodes.map((n): ComponentNode => (n.id === head && n.kind === 'assembly' ? { ...n, assembly: replaceLevel(n.assembly, rest, inner) } : n)),
  }
}

const freeId = (asm: Assembly, base: string) => {
  for (let i = 1; ; i++) if (!asm.nodes.some((n) => n.id === `${base}-${i}`)) return `${base}-${i}`
}

export type Attachment = {
  readonly ok: boolean
  readonly reason?: string
  /** The new part's pose in the world (for the ghost), and its node path. */
  readonly world?: { readonly position: Vec3; readonly quaternion: Quat }
  readonly path?: string
  readonly assembly?: Assembly
}

/**
 * Mount a kit part on the surface a ray hit: pick that part's face whose normal matches the surface,
 * slide the new part there and let the snap solver seat it flush. A load gets a toggle switch and
 * wire runs to the battery beside it; a solar panel charges that battery; a tube is bolted on.
 */
export function snapOn(hit: PartHit, kit: PartKit): Attachment {
  const b = hit.build
  if (doorsOf(compiledOf(b)).has(hit.path)) return { ok: false, reason: 'the door swings; fit it to a wall' }
  const asm = assemblyOf(b)
  const lv = levelOf(asm, hit.path)
  if (!lv) return { ok: false, reason: 'nothing to mount on there' }
  const { level, node } = lv
  const target = findNode(level.asm, node)
  if (!target || target.kind !== 'part') return { ok: false, reason: 'nothing to mount on there' }
  // The surface, in the level's frame.
  const toLevel = invertPose(level.frame)
  const point = transformPoint(toLevel, toLocal(b.pose, hit.point))
  const normal = normalize(rotate(toLevel.quaternion, rotate(yawQuat(-b.pose.yaw), hit.normal)))
  let face: { id: string; dot: number } | undefined
  for (const p of target.part.ports) {
    if (p.kind !== 'face' && p.kind !== 'mount') continue
    const f = portFrame(target.pose, p)
    const d = f.normal[0] * normal[0] + f.normal[1] * normal[1] + f.normal[2] * normal[2]
    if (!face || d > face.dot) face = { id: p.id, dot: d }
  }
  if (!face || face.dot < 0.6) return { ok: false, reason: `no flat face on the ${target.part.name} there` }
  const bank = level.asm.nodes.find((n): n is Extract<ComponentNode, { kind: 'part' }> => n.kind === 'part' && n.part.electrical?.kind === 'battery')
  const busV = bank?.part.electrical?.kind === 'battery' ? bank.part.electrical.nominalV : 12
  let spec: PartSpec
  try {
    spec = kit.make(busV)
  } catch (e) {
    return { ok: false, reason: (e as Error).message }
  }
  const mountPort = spec.ports.find((p) => p.id === kit.mount)!
  const id = freeId(level.asm, kit.id)
  // Start it just off the surface, already turned to face it; the solver does the rest.
  const q = quatFromTo(mountPort.normal, [-normal[0], -normal[1], -normal[2]])
  const start: Vec3 = [point[0] + normal[0] * 0.2, point[1] + normal[1] * 0.2, point[2] + normal[2] * 0.2]
  let inner = addNode(level.asm, partNode(id, spec, { position: start, quaternion: q }))
  const seat = snapNode(inner, { node: id, port: kit.mount }, { node, port: face.id }, 'flush')
  if (!seat.ok) return { ok: false, reason: seat.issues.map((i) => i.message).join('; ') }
  inner = setPose(inner, id, seat.pose)
  try {
    if (kit.role === 'structure')
      inner = connect(inner, { a: { node: id, port: kit.mount }, b: { node, port: face.id }, behavior: 'fastened', fastener: { bolt: hexBolt({ diameterMm: 9.525, lengthMm: 64, torqueNm: 40 }), count: 2, spacingM: 0.03 } })
    else inner = connect(inner, { a: { node: id, port: kit.mount }, b: { node, port: face.id }, behavior: 'fixed' })
    if (bank && bank.id !== id) {
      const run = Math.hypot(...(seat.pose.position.map((v, i) => v - bank.pose.position[i]) as Vec3)) + 0.5
      if (kit.role === 'load') {
        const amps = (spec.electrical?.kind === 'load' ? spec.electrical.ratedW : 100) / busV
        const awg = amps < 12 ? 14 : amps < 28 ? 10 : amps < 45 ? 8 : 6
        // Its switch sits on the same surface beside it.
        const sw = freeId(inner, `${id}-switch`)
        const sideways = rotate(seat.pose.quaternion, [0, 0, 0.15])
        inner = addNode(inner, partNode(sw, toggleSwitch({ ratingA: 40, on: true }), { position: [seat.pose.position[0] + sideways[0], seat.pose.position[1] + sideways[1], seat.pose.position[2] + sideways[2]], quaternion: seat.pose.quaternion }))
        const swSeat = snapNode(inner, { node: sw, port: 'mount' }, { node, port: face.id }, 'flush')
        if (swSeat.ok) inner = setPose(inner, sw, swSeat.pose)
        inner = connect(inner, { a: { node: sw, port: 'mount' }, b: { node, port: face.id }, behavior: 'fixed' })
        inner = connect(inner, { a: { node: bank.id, port: 'pos' }, b: { node: sw, port: 'in' }, behavior: 'wire', wire: { awg, lengthM: run } })
        inner = connect(inner, { a: { node: sw, port: 'out' }, b: { node: id, port: 'in' }, behavior: 'wire', wire: { awg, lengthM: 0.3 } })
        inner = connect(inner, { a: { node: id, port: 'out' }, b: { node: bank.id, port: 'neg' }, behavior: 'wire', wire: { awg, lengthM: run } })
      } else if (kit.role === 'source') {
        inner = connect(inner, { a: { node: id, port: 'pos' }, b: { node: bank.id, port: 'pos' }, behavior: 'wire', wire: { awg: 12, lengthM: run } })
        inner = connect(inner, { a: { node: id, port: 'neg' }, b: { node: bank.id, port: 'neg' }, behavior: 'wire', wire: { awg: 12, lengthM: run } })
      }
    }
  } catch (e) {
    return { ok: false, reason: (e as Error).message }
  }
  const whole = replaceLevel(asm, level.path, inner)
  const top = composePose(level.frame, seat.pose)
  const q2 = yawQuat(b.pose.yaw)
  return {
    ok: true,
    world: { position: toWorld(b.pose, top.position), quaternion: quatMul(q2, top.quaternion) },
    path: [...level.path, id].join('/'),
    assembly: whole,
  }
}

/** Commit a snap-on part: the build's document now holds it. Rejected if it would not compile clean. */
export function attach(field: FieldState, hit: PartHit, kit: PartKit): { field: FieldState; attachment: Attachment } {
  const a = snapOn(hit, kit)
  if (!a.ok || !a.assembly) return { field, attachment: a }
  const before = compiledOf(hit.build).issues.filter((i) => i.severity === 'error').length
  const after = compileAssembly(a.assembly).issues.filter((i) => i.severity === 'error')
  if (after.length > before) return { field, attachment: { ok: false, reason: after[after.length - 1].message } }
  return { field: rebuild(field, hit.build.id, a.assembly), attachment: a }
}
