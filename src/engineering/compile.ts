// Compile an assembly: flatten the recursive document into atomic parts with poses in the top
// assembly's frame, resolve every connection down to the parts that really carry it, and sum the
// mass, centre of gravity and inertia tensor (parallel-axis theorem) from the parts' own numbers.
// Pure: the same document always compiles to the same numbers.

import { type PartSpec, type Port, wireRunMassKg } from './catalog'
import {
  PATH_SEPARATOR, type Assembly, type Behavior, type ComponentNode, type Connection, portFrame, resolveNodePort, validateConnection,
} from './graph'
import {
  add, composePose, identityPose, type Mat3, mat3Add, type Pose, rotateInertia, scale, steiner, sub, transformPoint, type Vec3,
} from './math'
import { checkConnection, type Issue } from './snap'

export type FlatPart = {
  readonly path: string
  readonly spec: PartSpec
  /** Pose in the top assembly's frame. */
  readonly pose: Pose
  readonly massKg: number
  /** Centre of mass in the top assembly's frame. */
  readonly com: Vec3
  /** Inertia about its own centre of mass, in the top assembly's axes. */
  readonly inertia: Mat3
}

export type FlatEnd = { readonly part: string; readonly port: string }

export type FlatConnection = {
  readonly id: string
  readonly a: FlatEnd
  readonly b: FlatEnd
  readonly behavior: Behavior
  readonly source: Connection
}

/**
 * What the connections themselves weigh: bolts, nuts and washers placed at their joint, and wire runs
 * (copper and jacket) placed midway between their terminals. Counted in the mass, CG and inertia.
 */
export type Hardware = { readonly connection: string; readonly massKg: number; readonly at: Vec3 }

export type MassProperties = { readonly massKg: number; readonly cg: Vec3; readonly inertia: Mat3 }

export type CompiledAssembly = MassProperties & {
  readonly name: string
  readonly parts: readonly FlatPart[]
  readonly byPath: ReadonlyMap<string, FlatPart>
  readonly connections: readonly FlatConnection[]
  readonly hardware: readonly Hardware[]
  readonly issues: readonly Issue[]
}

function flattenNodes(
  nodes: readonly ComponentNode[],
  parent: Pose,
  prefix: string,
  parts: FlatPart[],
) {
  for (const n of nodes) {
    const pose = composePose(parent, n.pose)
    const path = prefix + n.id
    if (n.kind === 'part') {
      const s = n.part
      parts.push({
        path, spec: s, pose,
        massKg: s.massKg,
        com: transformPoint(pose, s.com),
        inertia: rotateInertia(s.inertia, pose.quaternion),
      })
    } else {
      flattenNodes(n.assembly.nodes, pose, path + PATH_SEPARATOR, parts)
    }
  }
}

function flattenConnections(asm: Assembly, prefix: string, out: FlatConnection[]) {
  for (const c of asm.connections) {
    // A document assembled by hand meets the same rules as one built with connect().
    try {
      validateConnection(asm, c)
    } catch (e) {
      throw new Error(`compile: connection ${prefix}${c.id}: ${(e as Error).message}`)
    }
    const end = (ref: Connection['a']): FlatEnd => {
      const node = asm.nodes.find((n) => n.id === ref.node)
      const r = node && resolveNodePort(node, ref.port)
      if (!r) throw new Error(`compile: connection ${prefix}${c.id} has no port ${ref.node}.${ref.port}`)
      return { part: prefix + r.partPath, port: r.partPort }
    }
    out.push({ id: prefix + c.id, a: end(c.a), b: end(c.b), behavior: c.behavior, source: c })
  }
  for (const n of asm.nodes) if (n.kind === 'assembly') flattenConnections(n.assembly, prefix + n.id + PATH_SEPARATOR, out)
}

/** Mass, centre of gravity and inertia about the centre of gravity of a set of bodies. */
export function massProperties(bodies: readonly { massKg: number; com: Vec3; inertia?: Mat3 }[]): MassProperties {
  let massKg = 0
  let moment: Vec3 = [0, 0, 0]
  for (const b of bodies) {
    massKg += b.massKg
    moment = add(moment, scale(b.com, b.massKg))
  }
  const cg: Vec3 = massKg > 0 ? scale(moment, 1 / massKg) : [0, 0, 0]
  let inertia: Mat3 = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const b of bodies) {
    if (b.inertia) inertia = mat3Add(inertia, b.inertia)
    inertia = mat3Add(inertia, steiner(b.massKg, sub(b.com, cg)))
  }
  return { massKg, cg, inertia }
}

/** A part's port in the top assembly's frame. */
export function worldPort(part: FlatPart, portId: string): { port: Port; position: Vec3; normal: Vec3; tangent: Vec3 } {
  const port = part.spec.ports.find((p) => p.id === portId)
  if (!port) throw new Error(`${part.path} has no port "${portId}"`)
  return { port, ...portFrame(part.pose, port) }
}

export function compileAssembly(asm: Assembly, root: Pose = identityPose()): CompiledAssembly {
  const parts: FlatPart[] = []
  flattenNodes(asm.nodes, root, '', parts)
  const byPath = new Map(parts.map((p) => [p.path, p]))
  const connections: FlatConnection[] = []
  flattenConnections(asm, '', connections)
  const hardware: Hardware[] = []
  const issues: Issue[] = []
  for (const c of connections) {
    const pa = byPath.get(c.a.part), pb = byPath.get(c.b.part)
    if (!pa || !pb) throw new Error(`compile: connection ${c.id} points at a missing part`)
    const f = c.source.fastener
    if (f) {
      hardware.push({ connection: c.id, massKg: f.bolt.massKg * f.count, at: worldPort(pa, c.a.port).position })
      if (f.bolt.fastener?.overTorqued)
        issues.push({ severity: 'error', connection: c.id, message: `bolt yielded while tightening: ${f.bolt.fastener.torqueNm} N·m is past its yield preload` })
    }
    const wa = worldPort(pa, c.a.port), wb = worldPort(pb, c.b.port)
    const w = c.source.wire
    if (w) hardware.push({ connection: c.id, massKg: wireRunMassKg(w.awg, w.lengthM), at: scale(add(wa.position, wb.position), 0.5) })
    issues.push(...checkConnection(c, wa, wb))
  }
  const totals = massProperties([...parts, ...hardware.map((h) => ({ massKg: h.massKg, com: h.at }))])
  return { name: asm.name, parts, byPath, connections, hardware, issues, ...totals }
}
