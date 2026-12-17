// What the pilot has built in the field and the strips they have staked: plain, validated data.
// A placed build is a real engineering assembly saved through src/engineering/serialize.ts, at a
// free pose in the world (no grid), plus the few facts about it that change while it stands:
// wood in its stoves, how its switches are set, charge and electrical faults, and structural
// damage. Headless and pure: no rendering or storage.

import { drawingTool } from './homebuilt'
import { machineType } from './equipment'
import { readDrive, type Drive } from './power'
import {
  type Assembly, type AssemblyDocument, cabinPowerHeatingBlueprint, cargoRackBlueprint, cargoWinchBlueprint, compileAssembly,
  type CompiledAssembly, deserializeAssembly, rotate, toDocument, type Vec3, windsockMastBlueprint, woodStoveShelterBlueprint,
} from '../engineering'

/** World pose of a build's assembly frame: its origin on the ground and a turn about +Y. */
export type WorldPose = { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number }

export type StoveState = { readonly fuelKg: number; readonly lit: boolean }

/** Split spruce a field stove's firebox holds when packed full, kg. */
export const FIREBOX_KG = 40

export type ElectricalCondition = { ah?: number; open?: boolean; welded?: boolean; cause?: string }
/**
 * A member or joint the structure check found yielded or broken. It stays so until its part is
 * replaced. A temporary field brace over it ('braced') carries part of the load again, keeping the
 * cause of the damage underneath, until the brace gives way or the part is replaced.
 */
export type StructuralDamage = { readonly status: 'yielded' | 'failed' | 'braced'; readonly cause: string }
export type PackedCondition = Pick<PlacedBuild,'stoves'|'switches'|'structural'|'electrical'>
export type PlacedBuild = {
  readonly drive?: Drive
  /** Charge and electrical damage follow the fitted part through saves and snap edits. */
  readonly electrical?: Readonly<Record<string, ElectricalCondition>>
  /** Structural damage by part path (a member) or connection id (a joint), as the load check names them. */
  readonly structural?: Readonly<Record<string, StructuralDamage>>
  readonly id: string
  readonly name: string
  /** The blueprint or part it started from (later snap-on parts are in the document itself). */
  readonly blueprint: string
  readonly pose: WorldPose
  readonly document: AssemblyDocument
  /** Wood in each stove (by part path) and whether it burns. */
  readonly stoves: Readonly<Record<string, StoveState>>
  /** Toggle switches the pilot has thrown, by part path. */
  readonly switches: Readonly<Record<string, boolean>>
}

export const STRIP_SURFACES = ['gravel', 'grass', 'sand', 'ice', 'rock'] as const
export type StripSurface = (typeof STRIP_SURFACES)[number]

export type CustomStrip = {
  readonly id: string
  readonly name: string
  /** Centre of the runway, m. */
  readonly x: number
  readonly z: number
  /** Graded height of the runway centre, m. */
  readonly y: number
  /** Clockwise from −Z in radians, as Plane.heading and land.ts strips. */
  readonly heading: number
  readonly lengthM: number
  readonly widthM: number
  readonly surface: StripSurface
}

export type FieldState = { readonly builds: readonly PlacedBuild[]; readonly strips: readonly CustomStrip[] }

export const emptyField = (): FieldState => ({ builds: [], strips: [] })

// ───────────────────────────── what can be built ─────────────────────────────

export type Blueprint = { readonly id: string; readonly name: string; readonly make: () => Assembly }

/** The starter structures, each a real assembly from the engineering presets. */
export const BLUEPRINTS: readonly Blueprint[] = [
  { id: 'shelter', name: 'Wood-stove shelter', make: () => woodStoveShelterBlueprint() },
  { id: 'cabin', name: 'Wind-charged heated cabin', make: () => cabinPowerHeatingBlueprint() },
  { id: 'winch', name: 'Electric cargo winch', make: () => cargoWinchBlueprint() },
  { id: 'windsock', name: 'Windsock mast', make: () => windsockMastBlueprint() },
  { id: 'rack', name: 'Cargo rack', make: () => cargoRackBlueprint() },
]

export const blueprint = (id: string) => BLUEPRINTS.find((b) => b.id === id)

// ───────────────────────────── geometry ─────────────────────────────

export const yawQuat = (yaw: number): [number, number, number, number] => [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]

/** A point in a build's assembly frame, in the world. */
export function toWorld(pose: WorldPose, p: Vec3): Vec3 {
  const r = rotate(yawQuat(pose.yaw), p)
  return [pose.x + r[0], pose.y + r[1], pose.z + r[2]]
}

/** A world point in a build's assembly frame. */
export function toLocal(pose: WorldPose, p: Vec3): Vec3 {
  return rotate(yawQuat(-pose.yaw), [p[0] - pose.x, p[1] - pose.y, p[2] - pose.z])
}

/** Half extents of a part's shape in its own frame (cylinders run along local X). */
export function halfExtents(shape: CompiledAssembly['parts'][number]['spec']['shape']): Vec3 {
  return shape.kind === 'box' ? [shape.size[0] / 2, shape.size[1] / 2, shape.size[2] / 2] : [shape.length / 2, shape.radius, shape.radius]
}

/** Parts that are solid things (not the air inside a shelter). */
export const solid = (p: CompiledAssembly['parts'][number]) => !p.spec.zone && p.spec.massKg > 0

/** True iff `where` names a structural member (with a cross-section) or fastened joint in `c`. */
export function isStructuralLocation(c: CompiledAssembly, where: string): boolean {
  const part = c.byPath.get(where)
  if (part) return !!part.spec.section
  const conn = c.connections.find((x) => x.id === where)
  return !!conn && conn.behavior === 'fastened' && !!conn.source.fastener?.bolt.fastener
}

const boundsCache = new WeakMap<CompiledAssembly, { min: Vec3; max: Vec3 }>()
/** Axis-aligned bounds of the solid parts, in the assembly frame. */
export function bounds(c: CompiledAssembly): { min: Vec3; max: Vec3 } {
  let b = boundsCache.get(c)
  if (!b) boundsCache.set(c, (b = measure(c)))
  return b
}
function measure(c: CompiledAssembly): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const p of c.parts) {
    if (!solid(p)) continue
    if (p.spec.shape.kind === 'cylinder') {
      const hl = p.spec.shape.length / 2, rad = p.spec.shape.radius
      const ax = rotate(p.pose.quaternion, [1, 0, 0])
      for (let i = 0; i < 3; i++) {
        const ext = hl * Math.abs(ax[i]) + rad * Math.sqrt(Math.max(0, 1 - ax[i] * ax[i]))
        const lo = p.pose.position[i] - ext, hi = p.pose.position[i] + ext
        if (lo < min[i]) min[i] = lo
        if (hi > max[i]) max[i] = hi
      }
      continue
    }
    const h = halfExtents(p.spec.shape)
    for (let k = 0; k < 8; k++) {
      const corner: Vec3 = [k & 1 ? h[0] : -h[0], k & 2 ? h[1] : -h[1], k & 4 ? h[2] : -h[2]]
      const r = rotate(p.pose.quaternion, corner)
      for (let i = 0; i < 3; i++) {
        const v = p.pose.position[i] + r[i]
        if (v < min[i]) min[i] = v
        if (v > max[i]) max[i] = v
      }
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0] }
  return { min, max }
}

/** The footprint on the ground: a circle about the build's origin that holds all of it, m. */
export const footprintRadius = (c: CompiledAssembly) => radiusOf(bounds(c))

/** A circle about the origin that holds a box's footprint, m. */
export function radiusOf({ min, max }: { readonly min: Vec3; readonly max: Vec3 }) {
  return Math.max(Math.hypot(min[0], min[2]), Math.hypot(max[0], min[2]), Math.hypot(min[0], max[2]), Math.hypot(max[0], max[2]))
}

// ───────────────────────────── edits ─────────────────────────────

const assemblies = new WeakMap<AssemblyDocument, Assembly>()
/** The live assembly of a build (loaded once per document). */
export function assemblyOf(b: PlacedBuild): Assembly {
  let a = assemblies.get(b.document)
  if (!a) assemblies.set(b.document, (a = deserializeAssembly(b.document)))
  return a
}

function nextId(field: FieldState, base: string) {
  const used = new Set(field.builds.map((b) => b.id))
  for (let i = field.builds.length + 1; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`
}

/** Put a new build into the field at a pose. */
export function place(field: FieldState, from: string, name: string, asm: Assembly, pose: WorldPose, drive?: Drive, condition?: PackedCondition): { field: FieldState; build: PlacedBuild } {
  if (![pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite)) throw new Error('place: pose must be finite')
  const document = toDocument(asm)
  assemblies.set(document, asm)
  const t = machineType(from) ?? drawingTool(asm)
  const build: PlacedBuild = {
    ...(t ? { drive: drive ?? readDrive(t, machineType(from) ? undefined : { fuelL: 0 }) } : {}),
    id: nextId(field, from),
    name,
    blueprint: from,
    pose: { ...pose },
    document,
    stoves: {},
    switches: {},
    ...condition,
  }
  return { field: { ...field, builds: [...field.builds, build] }, build }
}

/** Replace a build's assembly (after a part was snapped on), keeping what it remembers. */
export function rebuild(field: FieldState, id: string, asm: Assembly): FieldState {
  const document = toDocument(asm)
  assemblies.set(document, asm)
  return { ...field, builds: field.builds.map((b) => (b.id === id ? { ...b, document } : b)) }
}

export function dismantle(field: FieldState, id: string): FieldState {
  if (!field.builds.some((b) => b.id === id)) throw new Error(`dismantle: no build "${id}"`)
  return { ...field, builds: field.builds.filter((b) => b.id !== id) }
}

export function remember(field: FieldState, id: string, what: Partial<Pick<PlacedBuild, 'stoves' | 'switches' | 'electrical' | 'structural'>>): FieldState {
  return { ...field, builds: field.builds.map((b) => (b.id === id ? { ...b, ...what } : b)) }
}

export function addStrip(field: FieldState, strip: Omit<CustomStrip, 'id'>): { field: FieldState; strip: CustomStrip } {
  const used = new Set(field.strips.map((s) => s.id))
  let n = field.strips.length + 1
  while (used.has(`strip-${n}`)) n++
  const s: CustomStrip = { ...strip, id: `strip-${n}` }
  return { field: { ...field, strips: [...field.strips, s] }, strip: s }
}

// ───────────────────────────── validation ─────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const text = (v: unknown, max = 60): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

function pose(v: unknown): WorldPose | undefined {
  if (!isObj(v) || !finite(v.x) || !finite(v.y) || !finite(v.z) || !finite(v.yaw)) return
  if (Math.abs(v.x) > 30000 || Math.abs(v.z) > 30000 || Math.abs(v.y) > 9000) return
  return { x: v.x, y: v.y, z: v.z, yaw: v.yaw }
}

/** One saved build, or undefined if any of it is malformed (its document is fully re-validated). */
export function readBuild(v: unknown): PlacedBuild | undefined {
  if (!isObj(v) || !text(v.id) || !text(v.name, 80) || !text(v.blueprint)) return
  const at = pose(v.pose)
  if (!at || !isObj(v.stoves) || !isObj(v.switches)) return
  let asm: Assembly
  try {
    asm = deserializeAssembly(v.document)
  } catch {
    return
  }
  const stoves: Record<string, StoveState> = {}
  for (const [k, s] of Object.entries(v.stoves)) {
    if (!isObj(s) || !finite(s.fuelKg) || s.fuelKg < 0 || typeof s.lit !== 'boolean') return
    // No more wood than the firebox holds (an older save may have overfilled it).
    stoves[k] = { fuelKg: Math.min(s.fuelKg, FIREBOX_KG), lit: s.lit }
  }
  const switches: Record<string, boolean> = {}
  for (const [k, s] of Object.entries(v.switches)) {
    if (typeof s !== 'boolean') return
    switches[k] = s
  }
  const document = toDocument(asm)
  assemblies.set(document, asm)
  const electrical: Record<string, ElectricalCondition> = Object.create(null)
  if (isObj(v.electrical))
    for (const [key, e] of Object.entries(v.electrical)) {
      if (!isObj(e)) continue
      electrical[key] = {
        ah: finite(e.ah) && e.ah >= 0 ? e.ah : undefined,
        open: e.open === true || undefined,
        welded: e.welded === true || undefined,
        cause: text(e.cause, 256) ? e.cause : undefined,
      }
    }
  const structural: Record<string, StructuralDamage> = Object.create(null)
  if (isObj(v.structural)) {
    const entries = Object.entries(v.structural)
    if (entries.length) {
      const c = compileAssembly(asm)
      for (const [key, e] of entries)
        if (
          isObj(e) &&
          (e.status === 'yielded' || e.status === 'failed' || e.status === 'braced') &&
          text(e.cause, 256) &&
          isStructuralLocation(c, key)
        )
          structural[key] = { status: e.status, cause: e.cause }
    }
  }
  const tool = machineType(v.blueprint) ?? drawingTool(asm)
  return {
    ...(tool ? { drive: readDrive(tool, v.drive ?? (machineType(v.blueprint) ? undefined : {fuelL:0})) } : {}),
    id: v.id,
    name: v.name,
    blueprint: v.blueprint,
    pose: at,
    document,
    stoves,
    switches,
    ...(Object.keys(electrical).length ? { electrical } : {}),
    ...(Object.keys(structural).length ? { structural } : {}),
  }
}

export function readStrip(v: unknown): CustomStrip | undefined {
  if (!isObj(v) || !text(v.id) || !text(v.name, 40)) return
  if (![v.x, v.z, v.y, v.heading, v.lengthM, v.widthM].every(finite)) return
  const s = v as unknown as CustomStrip
  if (Math.abs(s.x) > 22000 || Math.abs(s.z) > 22000 || s.lengthM < 60 || s.lengthM > 1500 || s.widthM < 6 || s.widthM > 80) return
  if (!(STRIP_SURFACES as readonly unknown[]).includes(s.surface)) return
  return { id: s.id, name: s.name, x: s.x, z: s.z, y: s.y, heading: s.heading, lengthM: s.lengthM, widthM: s.widthM, surface: s.surface }
}

/** Keep the well-formed entries of a saved list, each id once. Anything else is dropped. */
function readList<T extends { id: string }>(v: unknown, read: (x: unknown) => T | undefined): T[] {
  if (!Array.isArray(v)) return []
  const out: T[] = []
  for (const x of v) {
    const r = read(x)
    if (r && !out.some((o) => o.id === r.id)) out.push(r)
  }
  return out
}
export const readBuilds = (v: unknown) => readList(v, readBuild)
export const readStrips = (v: unknown) => readList(v, readStrip)

/** The field as JSON text and back, through the same validation a save goes through. */
export const fieldToJSON = (f: FieldState) => JSON.stringify(f)
export function fieldFromJSON(json: string): FieldState {
  const v = JSON.parse(json) as unknown
  return isObj(v) ? { builds: readBuilds(v.builds), strips: readStrips(v.strips) } : emptyField()
}

/** Whether a load-check location (a part path or a connection id) is this part or one of its joints. */
export function touches(c: CompiledAssembly, where: string, path: string) {
  if (where === path) return true
  const j = c.connections.find((x) => x.id === where)
  return !!j && (j.a.part === path || j.b.part === path)
}

/** Compile a build's assembly, cached per document. */
const compiledCache = new WeakMap<AssemblyDocument, CompiledAssembly>()
export function compiledOf(b: PlacedBuild): CompiledAssembly {
  let c = compiledCache.get(b.document)
  if (!c) compiledCache.set(b.document, (c = compileAssembly(assemblyOf(b))))
  return c
}
