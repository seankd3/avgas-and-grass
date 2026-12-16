// Assemblies as plain JSON. A part is saved as its catalogue type and params only; loading rebuilds
// it from the catalogue and replays every node, connection and exposed port through the same edit
// functions the game uses, so a loaded document obeys exactly the rules a built one does.
// Strict: unknown keys, wrong types, non-finite numbers and non-unit quaternions are rejected.

import { buildPart, type ParamValue, type PartSpec } from './catalog'
import {
  addNode, type Assembly, type Behavior, type ComponentNode, connect, emptyAssembly, exposePort, partNode, subAssemblyNode,
} from './graph'
import type { Pose } from './math'

export const ASSEMBLY_FORMAT = 'gravel-and-gasoline/assembly'
export const ASSEMBLY_VERSION = 1

type SPart = { type: string; params: Record<string, ParamValue> }
type SPose = { position: [number, number, number]; quaternion: [number, number, number, number] }
type SNode = { kind: 'part'; id: string; pose: SPose; part: SPart } | { kind: 'assembly'; id: string; pose: SPose; assembly: SAssembly }
type SRef = { node: string; port: string }
type SConnection = {
  id: string
  a: SRef
  b: SRef
  behavior: Behavior
  fastener?: { bolt: SPart; count: number; spacingM?: number; shearPlanes?: number }
  wire?: { awg: number; lengthM: number }
  belt?: { pretensionN: number; frictionCoeff: number; wrapRad: number }
}
type SAssembly = { name: string; nodes: SNode[]; connections: SConnection[]; ports: { id: string; node: string; port: string }[] }
export type AssemblyDocument = { format: typeof ASSEMBLY_FORMAT; version: number; assembly: SAssembly }

const savePart = (p: PartSpec): SPart => ({ type: p.type, params: { ...p.params } })
const savePose = (p: Pose): SPose => ({ position: [...p.position], quaternion: [...p.quaternion] })

function save(asm: Assembly): SAssembly {
  return {
    name: asm.name,
    nodes: asm.nodes.map((n): SNode =>
      n.kind === 'part'
        ? { kind: 'part', id: n.id, pose: savePose(n.pose), part: savePart(n.part) }
        : { kind: 'assembly', id: n.id, pose: savePose(n.pose), assembly: save(n.assembly) },
    ),
    connections: asm.connections.map((c) => {
      const out: SConnection = { id: c.id, a: { ...c.a }, b: { ...c.b }, behavior: c.behavior }
      if (c.fastener) {
        out.fastener = { bolt: savePart(c.fastener.bolt), count: c.fastener.count }
        if (c.fastener.spacingM !== undefined) out.fastener.spacingM = c.fastener.spacingM
        if (c.fastener.shearPlanes !== undefined) out.fastener.shearPlanes = c.fastener.shearPlanes
      }
      if (c.wire) out.wire = { ...c.wire }
      if (c.belt) out.belt = { ...c.belt }
      return out
    }),
    ports: asm.ports.map((p) => ({ ...p })),
  }
}

export function toDocument(asm: Assembly): AssemblyDocument {
  return { format: ASSEMBLY_FORMAT, version: ASSEMBLY_VERSION, assembly: save(asm) }
}

export function serializeAssembly(asm: Assembly): string {
  return JSON.stringify(toDocument(asm))
}

// ───────────────────────────── strict loading ─────────────────────────────

class SchemaError extends Error {}
const bad = (path: string, what: string): never => {
  throw new SchemaError(`assembly document: ${path}: ${what}`)
}

function obj(v: unknown, path: string, required: string[], optional: string[] = []): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) bad(path, 'expected an object')
  const o = v as Record<string, unknown>
  for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) bad(path, `unknown key "${k}"`)
  for (const k of required) if (!(k in o)) bad(path, `missing "${k}"`)
  return o
}
const str = (v: unknown, path: string) => (typeof v === 'string' && v.length > 0 ? v : bad(path, 'expected a non-empty string'))
const fin = (v: unknown, path: string) => (typeof v === 'number' && Number.isFinite(v) ? v : bad(path, 'expected a finite number'))
const arr = (v: unknown, path: string) => (Array.isArray(v) ? v : bad(path, 'expected an array'))

const BEHAVIORS: readonly Behavior[] = ['fixed', 'fastened', 'hinge', 'slider', 'gear', 'belt', 'cable', 'wire', 'hose', 'signal']

function loadPose(v: unknown, path: string): Pose {
  const o = obj(v, path, ['position', 'quaternion'])
  const p = arr(o.position, `${path}.position`)
  const q = arr(o.quaternion, `${path}.quaternion`)
  if (p.length !== 3) bad(`${path}.position`, 'expected 3 numbers')
  if (q.length !== 4) bad(`${path}.quaternion`, 'expected 4 numbers')
  const position = p.map((x, i) => fin(x, `${path}.position[${i}]`)) as Pose['position']
  const quaternion = q.map((x, i) => fin(x, `${path}.quaternion[${i}]`)) as Pose['quaternion']
  if (Math.abs(Math.hypot(...quaternion) - 1) > 1e-6) bad(`${path}.quaternion`, 'not a unit quaternion')
  return { position, quaternion }
}

function loadPart(v: unknown, path: string): PartSpec {
  const o = obj(v, path, ['type', 'params'])
  const params = obj(o.params, `${path}.params`, Object.keys(o.params ?? {}))
  for (const [k, x] of Object.entries(params))
    if (typeof x !== 'string' && typeof x !== 'boolean' && !(typeof x === 'number' && Number.isFinite(x))) bad(`${path}.params.${k}`, 'expected a number, string or boolean')
  try {
    return buildPart(str(o.type, `${path}.type`), params)
  } catch (e) {
    return bad(path, (e as Error).message)
  }
}

function loadRef(v: unknown, path: string) {
  const o = obj(v, path, ['node', 'port'])
  return { node: str(o.node, `${path}.node`), port: str(o.port, `${path}.port`) }
}

function load(v: unknown, path: string): Assembly {
  const o = obj(v, path, ['name', 'nodes', 'connections', 'ports'])
  let asm = emptyAssembly(str(o.name, `${path}.name`))
  arr(o.nodes, `${path}.nodes`).forEach((nv, i) => {
    const np = `${path}.nodes[${i}]`
    const kind = (nv as { kind?: unknown })?.kind
    let node: ComponentNode
    if (kind === 'part') {
      const n = obj(nv, np, ['kind', 'id', 'pose', 'part'])
      node = partNode(str(n.id, `${np}.id`), loadPart(n.part, `${np}.part`), loadPose(n.pose, `${np}.pose`))
    } else if (kind === 'assembly') {
      const n = obj(nv, np, ['kind', 'id', 'pose', 'assembly'])
      node = subAssemblyNode(str(n.id, `${np}.id`), load(n.assembly, `${np}.assembly`), loadPose(n.pose, `${np}.pose`))
    } else return bad(`${np}.kind`, 'expected "part" or "assembly"')
    asm = guard(np, () => addNode(asm, node))
  })
  arr(o.connections, `${path}.connections`).forEach((cv, i) => {
    const cp = `${path}.connections[${i}]`
    const c = obj(cv, cp, ['id', 'a', 'b', 'behavior'], ['fastener', 'wire', 'belt'])
    const behavior = c.behavior as Behavior
    if (!BEHAVIORS.includes(behavior)) bad(`${cp}.behavior`, `unknown behaviour "${String(c.behavior)}"`)
    const input: Parameters<typeof connect>[1] & { fastener?: unknown } = {
      id: str(c.id, `${cp}.id`), a: loadRef(c.a, `${cp}.a`), b: loadRef(c.b, `${cp}.b`), behavior,
    }
    let extra = {}
    if (c.fastener !== undefined) {
      const f = obj(c.fastener, `${cp}.fastener`, ['bolt', 'count'], ['spacingM', 'shearPlanes'])
      extra = {
        ...extra,
        fastener: {
          bolt: loadPart(f.bolt, `${cp}.fastener.bolt`),
          count: fin(f.count, `${cp}.fastener.count`),
          ...(f.spacingM !== undefined ? { spacingM: fin(f.spacingM, `${cp}.fastener.spacingM`) } : {}),
          ...(f.shearPlanes !== undefined ? { shearPlanes: fin(f.shearPlanes, `${cp}.fastener.shearPlanes`) } : {}),
        },
      }
    }
    if (c.wire !== undefined) {
      const w = obj(c.wire, `${cp}.wire`, ['awg', 'lengthM'])
      extra = { ...extra, wire: { awg: fin(w.awg, `${cp}.wire.awg`), lengthM: fin(w.lengthM, `${cp}.wire.lengthM`) } }
    }
    if (c.belt !== undefined) {
      const bt = obj(c.belt, `${cp}.belt`, ['pretensionN', 'frictionCoeff', 'wrapRad'])
      extra = {
        ...extra,
        belt: { pretensionN: fin(bt.pretensionN, `${cp}.belt.pretensionN`), frictionCoeff: fin(bt.frictionCoeff, `${cp}.belt.frictionCoeff`), wrapRad: fin(bt.wrapRad, `${cp}.belt.wrapRad`) },
      }
    }
    asm = guard(cp, () => connect(asm, { ...input, ...extra }))
  })
  arr(o.ports, `${path}.ports`).forEach((pv, i) => {
    const pp = `${path}.ports[${i}]`
    const p = obj(pv, pp, ['id', 'node', 'port'])
    asm = guard(pp, () => exposePort(asm, str(p.id, `${pp}.id`), str(p.node, `${pp}.node`), str(p.port, `${pp}.port`)))
  })
  return asm
}

function guard<T>(path: string, f: () => T): T {
  try {
    return f()
  } catch (e) {
    if (e instanceof SchemaError) throw e
    return bad(path, (e as Error).message)
  }
}

/** Load an assembly from JSON text or a parsed document, validating every field. */
export function deserializeAssembly(input: string | unknown): Assembly {
  let doc: unknown = input
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input)
    } catch (e) {
      return bad('$', `not JSON: ${(e as Error).message}`)
    }
  }
  const d = obj(doc, '$', ['format', 'version', 'assembly'])
  if (d.format !== ASSEMBLY_FORMAT) bad('$.format', `expected "${ASSEMBLY_FORMAT}"`)
  if (d.version !== ASSEMBLY_VERSION) bad('$.version', `unsupported version ${String(d.version)}`)
  return load(d.assembly, '$.assembly')
}
